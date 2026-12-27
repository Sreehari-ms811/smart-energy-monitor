
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// ============================================
// CORS CONFIGURATION
// ============================================

const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
        "content-type, x-device-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
};

// ============================================
// RESPONSE HELPER
// ============================================

function reply(
    body: Record<string, unknown>,
    status = 200
): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            ...corsHeaders,
            "Content-Type": "application/json"
        }
    });
}

// ============================================
// DEVICE TOKEN COMPARISON
// ============================================

function safeTokenMatch(a: string, b: string): boolean {
    const encoder = new TextEncoder();
    const first = encoder.encode(a);
    const second = encoder.encode(b);

    let difference = first.length ^ second.length;
    const length = Math.max(first.length, second.length);

    for (let i = 0; i < length; i++) {
        difference |= (first[i] || 0) ^ (second[i] || 0);
    }

    return difference === 0;
}

// ============================================
// EMAIL ALERT FUNCTION
// ============================================

async function sendWastageEmail(
    email: string,
    power: number,
    threshold: number,
    timeout: number,
    detectedAt: string
): Promise<boolean> {

    const apiKey = Deno.env.get("RESEND_API_KEY") || "";
    const from = Deno.env.get("ENERGY_ALERT_FROM") ||
        "Smart Energy Monitor <onboarding@resend.dev>";

    if (!apiKey) {
        console.error("RESEND_API_KEY is missing.");
        return false;
    }

    const formattedDate = new Date(detectedAt).toLocaleString(
        "en-IN",
        {
            timeZone: "Asia/Kolkata",
            dateStyle: "medium",
            timeStyle: "long"
        }
    );

    const html = `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:24px;color:#222;">
            <h2 style="color:#dc2626;">Energy Wastage Detected!</h2>

            <p>
                Your Smart Energy Monitoring System has detected
                possible energy wastage.
            </p>

            <div style="background:#fff1f2;padding:18px;border-radius:10px;">
                <p><strong>Detection date and time:</strong><br>${formattedDate}</p>
                <p><strong>Current power consumption:</strong><br>${power.toFixed(2)} W</p>
                <p><strong>Configured power threshold:</strong><br>${threshold.toFixed(2)} W</p>
                <p><strong>No-motion timeout:</strong><br>${timeout} minutes</p>
            </div>

            <p>
                Power consumption remained above your configured
                threshold while no motion was detected.
            </p>

            <p>Please check whether the connected appliance needs to remain on.</p>

            <hr style="border:none;border-top:1px solid #ddd;margin:24px 0;">

            <p style="color:#777;font-size:12px;">
                This is an automatic alert from your Smart IoT-Based
                Electricity Monitoring System.
            </p>
        </div>
    `;

    try {
        const response = await fetch(
            "https://api.resend.com/emails",
            {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${apiKey}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    from,
                    to: [email],
                    subject: "Energy Wastage Detected - Smart Energy Monitor",
                    html
                })
            }
        );

        const result = await response.json();

        if (!response.ok) {
            console.error("Resend email error:", result);
            return false;
        }

        console.log("Wastage email sent:", result.id);
        return true;

    } catch (error) {
        console.error("Email request failed:", error);
        return false;
    }
}

// ============================================
// CHECK ENERGY WASTAGE
// ============================================

async function checkWastage(
    supabase: ReturnType<typeof createClient>,
    userId: string,
    deviceId: string,
    power: number,
    motion: boolean,
    readingTime: string
): Promise<string> {

    // Get user's settings.
    const { data: settings, error: settingsError } = await supabase
        .from("energy_settings")
        .select("wastage_threshold_w, idle_timeout_minutes")
        .eq("user_id", userId)
        .maybeSingle();

    if (settingsError) {
        console.error("Settings lookup failed:", settingsError);
        return "settings_error";
    }

    // Defaults for users without a saved settings row.
    const threshold = Number(settings?.wastage_threshold_w ?? 20);
    const timeout = Number(settings?.idle_timeout_minutes ?? 15);

    // Find the most recent reading that detected motion.
    const { data: lastMotion, error: motionError } = await supabase
        .from("energy_readings")
        .select("created_at")
        .eq("user_id", userId)
        .eq("device_id", deviceId)
        .eq("motion", true)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

    if (motionError) {
        console.error("Motion history lookup failed:", motionError);
        return "history_error";
    }

    let referenceTime: string | null = lastMotion?.created_at ?? null;

    // If motion has never been detected, use the first recorded reading.
    if (!referenceTime) {
        const { data: firstReading, error: firstError } = await supabase
            .from("energy_readings")
            .select("created_at")
            .eq("user_id", userId)
            .eq("device_id", deviceId)
            .order("created_at", { ascending: true })
            .limit(1)
            .maybeSingle();

        if (firstError) {
            console.error("First reading lookup failed:", firstError);
            return "history_error";
        }

        referenceTime = firstReading?.created_at ?? readingTime;
    }

    const idleMinutes = Math.max(
        0,
        (new Date(readingTime).getTime() -
            new Date(referenceTime).getTime()) / 60000
    );

    const wastageDetected =
        !motion &&
        power > threshold &&
        idleMinutes >= timeout;

    // ========================================
    // GET EXISTING ACTIVE INCIDENT
    // ========================================

    const { data: activeAlert, error: alertLookupError } = await supabase
        .from("energy_wastage_alerts")
        .select("*")
        .eq("user_id", userId)
        .eq("device_id", deviceId)
        .eq("is_active", true)
        .maybeSingle();

    if (alertLookupError) {
        console.error("Alert lookup failed:", alertLookupError);
        return "alert_lookup_error";
    }

    // ========================================
    // RESOLVE INCIDENT
    // ========================================

    if (!wastageDetected) {

        if (activeAlert) {
            const { error: resolveError } = await supabase
                .from("energy_wastage_alerts")
                .update({
                    is_active: false,
                    resolved_at: readingTime
                })
                .eq("id", activeAlert.id);

            if (resolveError) {
                console.error("Could not resolve alert:", resolveError);
                return "resolve_error";
            }

            console.log("Wastage incident resolved.");
            return "resolved";
        }

        return "normal";
    }

    // ========================================
    // CREATE A NEW INCIDENT IF NECESSARY
    // ========================================

    let alert = activeAlert;

    if (!alert) {
        const { data: newAlert, error: insertAlertError } = await supabase
            .from("energy_wastage_alerts")
            .insert({
                user_id: userId,
                device_id: deviceId,
                started_at: readingTime,
                is_active: true,
                power_at_detection: power,
                idle_timeout_minutes: timeout
            })
            .select("*")
            .single();

        if (insertAlertError) {
            // Another reading may have created the incident concurrently.
            if (insertAlertError.code === "23505") {
                const { data: existingAlert } = await supabase
                    .from("energy_wastage_alerts")
                    .select("*")
                    .eq("user_id", userId)
                    .eq("device_id", deviceId)
                    .eq("is_active", true)
                    .maybeSingle();

                alert = existingAlert;
            } else {
                console.error("Could not create alert:", insertAlertError);
                return "alert_insert_error";
            }
        } else {
            alert = newAlert;
        }
    }

    if (!alert) {
        return "alert_pending";
    }

    // ========================================
    // SEND EMAIL ONLY ONCE PER INCIDENT
    // ========================================

    if (alert.email_sent_at) {
        return "already_notified";
    }

    // Get the user's registered email from Supabase Auth.
    const { data: userData, error: userError } =
        await supabase.auth.admin.getUserById(userId);

    if (userError || !userData?.user?.email) {
        console.error("Could not retrieve user's email:", userError);
        return "email_address_error";
    }

    const email = userData.user.email;

    const emailSent = await sendWastageEmail(
        email,
        power,
        threshold,
        timeout,
        alert.started_at
    );

    if (!emailSent) {
        // Leave email_sent_at empty so the next reading can retry.
        return "email_pending";
    }

    // Mark the incident as notified only after successful delivery request.
    const { error: updateEmailError } = await supabase
        .from("energy_wastage_alerts")
        .update({
            email_sent_at: new Date().toISOString(),
            recipient_email: email
        })
        .eq("id", alert.id);

    if (updateEmailError) {
        console.error("Could not update email status:", updateEmailError);
        return "email_sent_update_error";
    }

    return "email_sent";
}

// ============================================
// MAIN EDGE FUNCTION
// ============================================

Deno.serve(async (req: Request) => {

    if (req.method === "OPTIONS") {
        return new Response("ok", { headers: corsHeaders });
    }

    if (req.method !== "POST") {
        return reply({
            success: false,
            error: "Only POST requests are allowed."
        }, 405);
    }

    // ========================================
    // READ SERVER SECRETS
    // ========================================

    const expectedToken = Deno.env.get("DEVICE_TOKEN") || "";
    const userId = Deno.env.get("DEVICE_USER_ID") || "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";

    let supabaseSecret =
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

    if (!supabaseSecret) {
        const secretKeysRaw =
            Deno.env.get("SUPABASE_SECRET_KEYS") || "";

        if (secretKeysRaw) {
            try {
                const parsed = JSON.parse(secretKeysRaw);
                supabaseSecret = parsed.default || "";
            } catch {
                return reply({
                    success: false,
                    error: "Invalid server secret configuration."
                }, 500);
            }
        }
    }

    if (!expectedToken || !userId || !supabaseUrl || !supabaseSecret) {
        console.error("Missing Edge Function secrets.");

        return reply({
            success: false,
            error: "Server configuration is incomplete."
        }, 500);
    }

    // ========================================
    // AUTHENTICATE DEVICE
    // ========================================

    const suppliedToken =
        req.headers.get("x-device-token") || "";

    if (!safeTokenMatch(suppliedToken, expectedToken)) {
        return reply({
            success: false,
            error: "Invalid device token."
        }, 401);
    }

    // ========================================
    // READ JSON PAYLOAD
    // ========================================

    let body: Record<string, unknown>;

    try {
        body = await req.json();
    } catch {
        return reply({
            success: false,
            error: "Request body must contain valid JSON."
        }, 400);
    }

    const voltage = Number(body.voltage);
    const current = Number(body.current);
    const energy = Number(body.energy_kwh);
    const motion = body.motion;

    // ========================================
    // VALIDATE SENSOR VALUES
    // ========================================

    if (
        !Number.isFinite(voltage) ||
        !Number.isFinite(current) ||
        !Number.isFinite(energy)
    ) {
        return reply({
            success: false,
            error: "Sensor readings must be valid numbers."
        }, 400);
    }

    if (typeof motion !== "boolean") {
        return reply({
            success: false,
            error: "Motion must be true or false."
        }, 400);
    }

    if (voltage < 0 || voltage > 25) {
        return reply({
            success: false,
            error: "Voltage must be between 0 and 25 V."
        }, 400);
    }

    if (current < 0 || current > 5) {
        return reply({
            success: false,
            error: "Current must be between 0 and 5 A."
        }, 400);
    }

    if (energy < 0 || energy > 1) {
        return reply({
            success: false,
            error: "Energy increment is outside the accepted range."
        }, 400);
    }

    // ========================================
    // CALCULATE DC ACTIVE POWER
    // ========================================

    const power = voltage * current;

    if (!Number.isFinite(power) || power > 125) {
        return reply({
            success: false,
            error: "Calculated power is invalid."
        }, 400);
    }

    // ========================================
    // CONNECT TO SUPABASE
    // ========================================

    const supabase = createClient(
        supabaseUrl,
        supabaseSecret,
        {
            auth: {
                autoRefreshToken: false,
                persistSession: false
            }
        }
    );

    // ========================================
    // SAVE SENSOR READING
    // ========================================

    const { data, error } = await supabase
        .from("energy_readings")
        .insert({
            user_id: userId,
            device_id: "ESP32-01",
            voltage,
            current,
            power,
            energy_kwh: energy,
            motion
        })
        .select("id, created_at")
        .single();

    if (error) {
        console.error("Database insertion error:", error);

        return reply({
            success: false,
            error: "Could not save the sensor reading."
        }, 500);
    }

    // ========================================
    // CHECK WASTAGE AND SEND EMAIL
    // ========================================

    let emailStatus = "not_checked";

    try {
        emailStatus = await checkWastage(
            supabase,
            userId,
            "ESP32-01",
            power,
            motion,
            data.created_at
        );
    } catch (error) {
        // Do not discard a successfully saved sensor reading
        // just because the email alert process encountered an error.
        console.error("Wastage check failed:", error);
        emailStatus = "check_error";
    }

    // ========================================
    // SUCCESS RESPONSE
    // ========================================

    return reply({
        success: true,
        message: "Energy reading saved successfully.",
        reading_id: data.id,
        created_at: data.created_at,
        voltage,
        current,
        power,
        energy_kwh: energy,
        motion,
        email_status: emailStatus
    }, 200);
});
