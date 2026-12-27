
import { supabase, pageURL } from "./supabase.js";

// ============================================
// SMART ENERGY MONITOR - DASHBOARD
// ============================================

const $ = (id) => document.getElementById(id);

let currentUser = null;
let chart = null;
let readings = [];
let refreshTimer = null;
let isRefreshing = false;

// Motion history tracking
let lastMotionAt = null;
let firstReadingAt = null;
let motionHistoryAvailable = false;

let settings = {
    monthly_budget: 1500,
    tariff_rate: 5,
    wastage_threshold_w: 20,
    idle_timeout_minutes: 15
};

// ============================================
// HELPERS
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
    $("motion").textContent = "--";
    $("readingTime").textContent = "--";

    $("lastUpdated").textContent =
        "Waiting for device data...";

    $("wastageAlert").classList.add("hidden");
}

// Returns the start of today and this month
// in the browser's local timezone.

function getLocalDayStart() {
    const now = new Date();

    return new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate()
    ).toISOString();
}

function getLocalMonthStart() {
    const now = new Date();

    return new Date(
        now.getFullYear(),
        now.getMonth(),
        1
    ).toISOString();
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
        console.error("Authentication error:", error);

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

    $("greeting").textContent =
        greeting + ", " + name + "!";

    $("userEmail").textContent =
        currentUser.email || "";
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

        showSettingsMessage(
            "Could not load settings: " + error.message,
            true
        );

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

    $("budgetInput").value =
        settings.monthly_budget;

    $("tariffInput").value =
        settings.tariff_rate;

    $("thresholdInput").value =
        settings.wastage_threshold_w;

    $("idleInput").value =
        settings.idle_timeout_minutes;
}

// ============================================
// SAVE SETTINGS
// ============================================

async function saveSettings(event) {
    event.preventDefault();

    const newSettings = {
        monthly_budget: Number($("budgetInput").value),
        tariff_rate: Number($("tariffInput").value),
        wastage_threshold_w: Number($("thresholdInput").value),
        idle_timeout_minutes: Number($("idleInput").value)
    };

    const values = Object.values(newSettings);

    if (
        values.some(
            (value) => !Number.isFinite(value) || value < 0
        )
    ) {
        showSettingsMessage(
            "Please enter valid non-negative numbers.",
            true
        );

        return;
    }

    if (
        !Number.isInteger(newSettings.idle_timeout_minutes) ||
        newSettings.idle_timeout_minutes < 1 ||
        newSettings.idle_timeout_minutes > 1440
    ) {
        showSettingsMessage(
            "No-motion timeout must be between 1 and 1440 minutes.",
            true
        );

        return;
    }

    const { error } = await supabase
        .from("energy_settings")
        .upsert(
            {
                user_id: currentUser.id,
                ...newSettings,
                updated_at: new Date().toISOString()
            },
            {
                onConflict: "user_id"
            }
        );

    if (error) {
        console.error("Settings save error:", error);

        showSettingsMessage(
            "Could not save settings: " + error.message,
            true
        );

        return;
    }

    settings = newSettings;

    showSettingsMessage(
        "Settings saved successfully."
    );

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

        $("lastUpdated").textContent =
            "Unable to load readings. Check Console.";

        $("historyBody").innerHTML =
            '<tr><td colspan="6">Could not load readings.</td></tr>';

        return;
    }

    readings = data || [];

    // Fetch motion history and first-ever reading.
    // This supports timeouts up to 24 hours.

    const [motionResult, firstResult] = await Promise.all([

        supabase
            .from("energy_readings")
            .select("created_at")
            .eq("user_id", currentUser.id)
            .eq("motion", true)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),

        supabase
            .from("energy_readings")
            .select("created_at")
            .eq("user_id", currentUser.id)
            .order("created_at", { ascending: true })
            .limit(1)
            .maybeSingle()

    ]);

    if (motionResult.error || firstResult.error) {
        console.error(
            "Motion history error:",
            motionResult.error || firstResult.error
        );

        motionHistoryAvailable = false;

    } else {
        lastMotionAt =
            motionResult.data?.created_at || null;

        firstReadingAt =
            firstResult.data?.created_at || null;

        motionHistoryAvailable = true;
    }

    await updateDashboard();
}

// ============================================
// ENERGY TOTALS
// ============================================

// Reads energy_kwh values directly from energy_readings.

async function calculateEnergy(startDate, endDate) {
    let total = 0;
    let offset = 0;
    const pageSize = 1000;

    while (true) {
        const { data, error } = await supabase
            .from("energy_readings")
            .select("energy_kwh")
            .eq("user_id", currentUser.id)
            .gte("created_at", startDate)
            .lt("created_at", endDate)
            .order("created_at", { ascending: true })
            .range(offset, offset + pageSize - 1);

        if (error) {
            throw error;
        }

        const rows = data || [];

        for (const row of rows) {
            total += Number(row.energy_kwh || 0);
        }

        if (rows.length < pageSize) {
            break;
        }

        offset += pageSize;
    }

    return total;
}

// ============================================
// TODAY'S ENERGY AND MONTHLY BILL
// ============================================

async function updateEnergyAndBilling() {
    const now = new Date();

    const todayStart = getLocalDayStart();
    const monthStart = getLocalMonthStart();
    const endDate = now.toISOString();

    try {
        const [todayUnits, monthUnits] = await Promise.all([
            calculateEnergy(todayStart, endDate),
            calculateEnergy(monthStart, endDate)
        ]);

        $("todayEnergy").textContent =
            todayUnits.toFixed(6) + " kWh";

        $("monthEnergy").textContent =
            monthUnits.toFixed(6) + " kWh";

        // Flat-tariff estimate, not an official utility bill.

        const currentBill =
            monthUnits * settings.tariff_rate;

        const daysElapsed = now.getDate();

        const daysInMonth = new Date(
            now.getFullYear(),
            now.getMonth() + 1,
            0
        ).getDate();

        const projectedBill =
            daysElapsed > 0
                ? (currentBill / daysElapsed) * daysInMonth
                : 0;

        $("currentBill").textContent =
            money(currentBill);

        $("projectedBill").textContent =
            money(projectedBill);

        $("budgetText").textContent =
            "Monthly budget: " +
            money(settings.monthly_budget);

        const percentage =
            settings.monthly_budget > 0
                ? Math.min(
                    (projectedBill / settings.monthly_budget) * 100,
                    100
                )
                : 0;

        $("budgetFill").style.width =
            percentage + "%";

        const budgetExceeded =
            settings.monthly_budget > 0 &&
            projectedBill >= settings.monthly_budget;

        $("budgetAlert").classList.toggle(
            "hidden",
            !budgetExceeded
        );

    } catch (error) {
        console.error("Energy calculation error:", error);

        $("todayEnergy").textContent = "Unavailable";
        $("monthEnergy").textContent = "Unavailable";

        $("currentBill").textContent = "Unavailable";
        $("projectedBill").textContent = "Unavailable";
    }
}

// ============================================
// POSSIBLE ENERGY WASTAGE DETECTION
// ============================================

function updateWastageAlert() {
    const alert = $("wastageAlert");

    if (
        readings.length === 0 ||
        !motionHistoryAvailable
    ) {
        alert.classList.add("hidden");
        return;
    }

    const latest = readings[0];

    const latestReadingTime =
        new Date(latest.created_at).getTime();

    // Device must be actively reporting.

    const readingAge =
        Date.now() - latestReadingTime;

    if (readingAge > 60000) {
        alert.classList.add("hidden");
        return;
    }

    const powerValue =
        Number(latest.power || 0);

    // Power must be above the configured threshold.

    if (powerValue <= settings.wastage_threshold_w) {
        alert.classList.add("hidden");
        return;
    }

    // Find the beginning of the current no-motion period.

    const noMotionStart = lastMotionAt
        ? new Date(lastMotionAt).getTime()
        : firstReadingAt
            ? new Date(firstReadingAt).getTime()
            : null;

    if (!noMotionStart) {
        alert.classList.add("hidden");
        return;
    }

    const idleDuration =
        Date.now() - noMotionStart;

    const requiredIdleDuration =
        settings.idle_timeout_minutes * 60 * 1000;

    const possibleWastage =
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

    if (!window.Chart) {
        console.error("Chart.js has not loaded.");
        return;
    }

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
        chart = new window.Chart(canvas, {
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

    chart.data.datasets[0].data =
        powerValues;

    chart.update();
}

// ============================================
// UPDATE DASHBOARD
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

        // Device is online if a reading arrived
        // within the last 60 seconds.

        const online = readingAge <= 60000;

        setDeviceStatus(online);

        $("lastUpdated").textContent =
            "Last update: " +
            formatDateTime(latest.created_at);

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

    await updateEnergyAndBilling();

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
    try {
        const authenticated = await checkUser();

        if (!authenticated) {
            return;
        }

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

        // Refresh periodically in case Realtime disconnects.

        refreshTimer = setInterval(async () => {
            if (isRefreshing) return;

            isRefreshing = true;

            try {
                await loadReadings();
            } finally {
                isRefreshing = false;
            }

        }, 15000);

    } catch (error) {
        console.error("Dashboard initialization failed:", error);

        $("lastUpdated").textContent =
            "Dashboard initialization failed. Check Console.";
    }
}

initializeDashboard();
