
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
        difference |=
            (first[i] || 0) ^ (second[i] || 0);
    }

    return difference === 0;
}

// ============================================
// MAIN EDGE FUNCTION
// ============================================

Deno.serve(async (req: Request) => {

    // Handle browser preflight requests.
    if (req.method === "OPTIONS") {
        return new Response("ok", {
            headers: corsHeaders
        });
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

    const expectedToken =
        Deno.env.get("DEVICE_TOKEN") || "";

    const userId =
        Deno.env.get("DEVICE_USER_ID") || "";

    const supabaseUrl =
        Deno.env.get("SUPABASE_URL") || "";

    // Prefer the manually configured backend secret.
    let supabaseSecret =
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

    // Optional support for a JSON object of secret keys.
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

    if (
        !expectedToken ||
        !userId ||
        !supabaseUrl ||
        !supabaseSecret
    ) {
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
    // INSERT READING
    // ========================================

    const { data, error } = await supabase
        .from("energy_readings")
        .insert({
            user_id: userId,
            device_id: "ESP32-01",
            voltage: voltage,
            current: current,
            power: power,
            energy_kwh: energy,
            motion: motion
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
    // SUCCESS RESPONSE
    // ========================================

    return reply({
        success: true,
        message: "Energy reading saved successfully.",
        reading_id: data.id,
        created_at: data.created_at,
        voltage: voltage,
        current: current,
        power: power,
        energy_kwh: energy,
        motion: motion
    }, 200);
});
