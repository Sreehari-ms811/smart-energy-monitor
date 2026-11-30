
import { supabase, pageURL } from "./supabase.js";

// ============================================
// SMART ENERGY MONITOR - DASHBOARD
// ============================================

const $ = (id) => document.getElementById(id);

let currentUser = null;
let chart = null;
let readings = [];
let refreshTimer = null;

let settings = {
    monthly_budget: 1500,
    tariff_rate: 5,
    wastage_threshold_w: 20,
    idle_timeout_minutes: 10
};

// ============================================
// HELPER FUNCTIONS
// ============================================

function money(value) {
    return "₹" + Number(value || 0).toFixed(2);
}

function formatTime(value) {
    return new Date(value).toLocaleTimeString("en-IN");
}

function formatDateTime(value) {
    return new Date(value).toLocaleString("en-IN");
}

function showSettingsMessage(message, error = false) {
    $("settingsMessage").textContent = message;
    $("settingsMessage").style.color =
        error ? "#c0392b" : "#176b45";
}

function setDeviceStatus(online) {
    const status = $("deviceStatus");

    status.textContent = online
        ? "Device Online"
        : "Device Offline";

    status.className = online
        ? "status online"
        : "status offline";
}

function showNoReadings() {
    $("voltage").textContent = "-- V";
    $("current").textContent = "-- A";
    $("power").textContent = "-- W";
    $("todayEnergy").textContent = "-- kWh";
    $("motion").textContent = "--";
    $("readingTime").textContent = "--";
    $("lastUpdated").textContent = "Waiting for device data...";
    $("wastageAlert").classList.add("hidden");
}

// ============================================
// AUTHENTICATION
// ============================================

async function checkUser() {
    const {
        data: { user },
        error
    } = await supabase.auth.getUser();

    if (error || !user) {
        window.location.replace(pageURL("index.html"));
        return false;
    }

    currentUser = user;
    return true;
}

async function logout() {
    const { error } = await supabase.auth.signOut();

    if (error) {
        alert("Logout failed: " + error.message);
        return;
    }

    window.location.replace(pageURL("index.html"));
}

// ============================================
// USER GREETING
// ============================================

function displayGreeting() {
    const name =
        currentUser.user_metadata?.full_name || "User";

    const hour = new Date().getHours();

    let greeting;

    if (hour >= 4 && hour < 12) {
        greeting = "Good Morning";
    } else if (hour >= 12 && hour < 17) {
        greeting = "Good Afternoon";
    } else if (hour >= 17 && hour < 21) {
        greeting = "Good Evening";
    } else {
        greeting = "Good Night";
    }

    $("greeting").textContent = greeting + ", " + name + "!";
    $("userEmail").textContent = currentUser.email || "";
}

// ============================================
// LOAD SETTINGS
// ============================================

async function loadSettings() {
    const { data, error } = await supabase
        .from("energy_settings")
        .select("*")
        .eq("user_id", currentUser.id)
        .maybeSingle();

    if (error) {
        console.error("Settings loading error:", error);
        showSettingsMessage(error.message, true);
        return;
    }

    if (data) {
        settings = {
            monthly_budget: Number(data.monthly_budget),
            tariff_rate: Number(data.tariff_rate),
            wastage_threshold_w: Number(data.wastage_threshold_w),
            idle_timeout_minutes: Number(data.idle_timeout_minutes)
        };
    }

    $("budgetInput").value = settings.monthly_budget;
    $("tariffInput").value = settings.tariff_rate;
    $("thresholdInput").value = settings.wastage_threshold_w;
    $("idleInput").value = settings.idle_timeout_minutes;
}

async function saveSettings(event) {
    event.preventDefault();

    const newSettings = {
        monthly_budget: Number($("budgetInput").value),
        tariff_rate: Number($("tariffInput").value),
        wastage_threshold_w: Number($("thresholdInput").value),
        idle_timeout_minutes: Number($("idleInput").value)
    };

    const values = Object.values(newSettings);

    if (values.some((value) => !Number.isFinite(value) || value < 0)) {
        showSettingsMessage(
            "Please enter valid non-negative numbers.",
            true
        );
        return;
    }

    if (
        newSettings.idle_timeout_minutes < 1 ||
        !Number.isInteger(newSettings.idle_timeout_minutes) ||
        newSettings.idle_timeout_minutes > 1440
    ) {
        showSettingsMessage(
            "Idle timeout must be a whole number between 1 and 1440 minutes.",
            true
        );
        return;
    }

    const { error } = await supabase
        .from("energy_settings")
        .upsert({
            user_id: currentUser.id,
            ...newSettings,
            updated_at: new Date().toISOString()
        });

    if (error) {
        showSettingsMessage(error.message, true);
        return;
    }

    settings = newSettings;

    showSettingsMessage("Settings saved successfully.");

    await updateDashboard();
}

// ============================================
// LOAD SENSOR READINGS
// ============================================

async function loadReadings() {
    const since = new Date(
        Date.now() - 24 * 60 * 60 * 1000
    ).toISOString();

    const { data, error } = await supabase
        .from("energy_readings")
        .select(
            "id, voltage, current, power, energy_kwh, motion, created_at, device_id"
        )
        .eq("user_id", currentUser.id)
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(500);

    if (error) {
        console.error("Reading load error:", error);
        return;
    }

    readings = data || [];

    await updateDashboard();
}

// ============================================
// TODAY'S ENERGY
// ============================================

async function updateTodayEnergy() {
    const { data, error } = await supabase.rpc(
        "get_today_energy"
    );

    if (error) {
        console.error("Today's energy error:", error);
        $("todayEnergy").textContent = "Unavailable";
        return;
    }

    $("todayEnergy").textContent =
        Number(data || 0).toFixed(4) + " kWh";
}

// ============================================
// MONTHLY ENERGY AND BILL
// ============================================

async function updateBilling() {
    const { data, error } = await supabase.rpc(
        "get_month_energy"
    );

    if (error) {
        console.error("Monthly energy error:", error);
        $("monthEnergy").textContent = "Unavailable";
        return;
    }

    const units = Number(data || 0);

    // Estimated bill using the configured flat tariff.
    const currentBill = units * settings.tariff_rate;

    const today = new Date();
    const daysElapsed = today.getDate();

    const daysInMonth = new Date(
        today.getFullYear(),
        today.getMonth() + 1,
        0
    ).getDate();

    const projectedBill =
        daysElapsed > 0
            ? (currentBill / daysElapsed) * daysInMonth
            : 0;

    $("monthEnergy").textContent =
        units.toFixed(4) + " kWh";

    $("currentBill").textContent =
        money(currentBill);

    $("projectedBill").textContent =
        money(projectedBill);

    $("budgetText").textContent =
        "Monthly budget: " + money(settings.monthly_budget);

    const percentage =
        settings.monthly_budget > 0
            ? Math.min(
                (projectedBill / settings.monthly_budget) * 100,
                100
            )
            : 0;

    $("budgetFill").style.width = percentage + "%";

    const budgetExceeded =
        settings.monthly_budget > 0 &&
        projectedBill >= settings.monthly_budget;

    $("budgetAlert").classList.toggle(
        "hidden",
        !budgetExceeded
    );
}

// ============================================
// POSSIBLE ENERGY WASTAGE DETECTION
// ============================================

function updateWastageAlert() {
    const alert = $("wastageAlert");

    if (readings.length === 0) {
        alert.classList.add("hidden");
        return;
    }

    const latest = readings[0];

    const power = Number(latest.power || 0);

    // No wastage warning when motion is currently detected.
    if (latest.motion === true) {
        alert.classList.add("hidden");
        return;
    }

    // Find the most recent reading that detected motion.
    const mostRecentMotion = readings.find(
        (reading) => reading.motion === true
    );

    // If motion was detected, idle duration starts after that.
    // Otherwise, use the oldest available reading as the
    // beginning of the observed no-motion period.
    const noMotionStart = mostRecentMotion
        ? new Date(mostRecentMotion.created_at).getTime()
        : new Date(
            readings[readings.length - 1].created_at
        ).getTime();

    const idleDuration =
        Date.now() - noMotionStart;

    const requiredIdleDuration =
        settings.idle_timeout_minutes * 60 * 1000;

    const possibleWastage =
        power >= settings.wastage_threshold_w &&
        idleDuration >= requiredIdleDuration;

    alert.classList.toggle(
        "hidden",
        !possibleWastage
    );
}

// ============================================
// RECENT READINGS TABLE
// ============================================

function updateHistory() {
    const body = $("historyBody");

    body.innerHTML = "";

    if (readings.length === 0) {
        body.innerHTML =
            '<tr><td colspan="6">No readings received yet.</td></tr>';
        return;
    }

    readings.slice(0, 20).forEach((reading) => {
        const row = document.createElement("tr");

        const values = [
            formatTime(reading.created_at),
            Number(reading.voltage).toFixed(2) + " V",
            Number(reading.current).toFixed(3) + " A",
            Number(reading.power).toFixed(2) + " W",
            reading.motion ? "Detected" : "Not detected",
            Number(reading.energy_kwh).toFixed(6) + " kWh"
        ];

        values.forEach((value) => {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.appendChild(cell);
        });

        body.appendChild(row);
    });
}

// ============================================
// POWER ANALYTICS CHART
// ============================================

function updateChart() {
    const canvas = $("energyChart");

    const chartReadings = [...readings]
        .reverse()
        .slice(-30);

    const labels = chartReadings.map((reading) =>
        formatTime(reading.created_at)
    );

    const powerValues = chartReadings.map((reading) =>
        Number(reading.power)
    );

    if (!chart) {
        chart = new Chart(canvas, {
            type: "line",

            data: {
                labels,
                datasets: [{
                    label: "Power Consumption (W)",
                    data: powerValues,
                    borderColor: "#238653",
                    backgroundColor: "rgba(35, 134, 83, 0.12)",
                    borderWidth: 2,
                    fill: true,
                    tension: 0.3
                }]
            },

            options: {
                responsive: true,
                maintainAspectRatio: false,

                interaction: {
                    intersect: false,
                    mode: "index"
                },

                scales: {
                    y: {
                        beginAtZero: true,
                        title: {
                            display: true,
                            text: "Power (Watts)"
                        }
                    },

                    x: {
                        title: {
                            display: true,
                            text: "Reading Time"
                        }
                    }
                }
            }
        });

        return;
    }

    chart.data.labels = labels;
    chart.data.datasets[0].data = powerValues;
    chart.update();
}

// ============================================
// UPDATE ALL DASHBOARD COMPONENTS
// ============================================

async function updateDashboard() {
    if (readings.length === 0) {
        setDeviceStatus(false);
        showNoReadings();
    } else {
        const latest = readings[0];

        const lastReadingTime =
            new Date(latest.created_at).getTime();

        const readingAge =
            Date.now() - lastReadingTime;

        // Device is considered online if its last reading
        // arrived within the last 60 seconds.
        const online = readingAge <= 60000;

        setDeviceStatus(online);

        $("lastUpdated").textContent =
            "Last update: " + formatDateTime(latest.created_at);

        $("readingTime").textContent =
            formatTime(latest.created_at);

        $("voltage").textContent =
            Number(latest.voltage).toFixed(2) + " V";

        $("current").textContent =
            Number(latest.current).toFixed(3) + " A";

        $("power").textContent =
            Number(latest.power).toFixed(2) + " W";

        $("motion").textContent =
            latest.motion ? "Detected" : "Not detected";
    }

    await updateTodayEnergy();
    await updateBilling();

    updateWastageAlert();
    updateHistory();
    updateChart();
}

// ============================================
// REALTIME CONNECTION
// ============================================

function subscribeToReadings() {
    supabase
        .channel("energy-readings-" + currentUser.id)
        .on(
            "postgres_changes",
            {
                event: "INSERT",
                schema: "public",
                table: "energy_readings",
                filter: "user_id=eq." + currentUser.id
            },
            async () => {
                await loadReadings();
            }
        )
        .subscribe((status) => {
            console.log("Realtime status:", status);
        });
}

// ============================================
// INITIALIZE DASHBOARD
// ============================================

async function initializeDashboard() {
    const authenticated = await checkUser();

    if (!authenticated) return;

    displayGreeting();

    $("settingsForm").addEventListener(
        "submit",
        saveSettings
    );

    $("logoutButton").addEventListener(
        "click",
        logout
    );

    await loadSettings();
    await loadReadings();

    subscribeToReadings();

    // Refresh readings periodically in case Realtime
    // temporarily disconnects.
    refreshTimer = setInterval(() => {
        loadReadings();
    }, 15000);
}

initializeDashboard();
