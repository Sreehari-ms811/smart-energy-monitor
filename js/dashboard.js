import { supabase, pageURL } from "./supabase.js";

// SMART ENERGY MONITOR - DASHBOARD
// Calendar, daily telemetry and display dates use Asia/Kolkata (IST).

const $ = (id) => document.getElementById(id);
const IST = "Asia/Kolkata";
const IST_OFFSET_MINUTES = 330;
const QUERY_PAGE_SIZE = 1000;

let currentUser = null;
let chart = null;
let readings = [];
let calendarUsage = new Map();
let calendarMonths = [];
let selectedDayKey = null;
let refreshTimer = null;
let midnightTimer = null;
let isRefreshing = false;
let currentISTDayKey = getISTDateKey(new Date());
let lastMotionAt = null;
let firstReadingAt = null;
let motionHistoryAvailable = false;
let historyIntervalValue = 1;
let historyIntervalUnit = "minutes";

let settings = {
    monthly_budget: 1500,
    tariff_rate: 5,
    wastage_threshold_w: 20,
    idle_timeout_minutes: 15
};

function money(value) {
    return "₹" + Number(value || 0).toFixed(2);
}

function formatTime(value) {
    return new Date(value).toLocaleTimeString("en-IN", {
        timeZone: IST,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
    });
}

function formatDateTime(value) {
    return new Date(value).toLocaleString("en-IN", {
        timeZone: IST,
        dateStyle: "medium",
        timeStyle: "medium"
    });
}

function formatDate(value) {
    return new Date(value).toLocaleDateString("en-IN", {
        timeZone: IST,
        day: "2-digit",
        month: "short",
        year: "numeric"
    });
}

function showSettingsMessage(message, error = false) {
    $("settingsMessage").textContent = message;
    $("settingsMessage").style.color = error ? "#c0392b" : "#176b45";
}

function setDeviceStatus(online) {
    const status = $("deviceStatus");
    status.textContent = online ? "Device Online" : "Device Offline";
    status.className = online ? "status online" : "status offline";
}

function getISTParts(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: IST,
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(date);

    const result = {};
    for (const part of parts) {
        if (part.type !== "literal") result[part.type] = Number(part.value);
    }
    return result;
}

function getISTDateKey(date) {
    const p = getISTParts(date);
    return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

function istMidnightISO(year, monthIndex, day = 1) {
    // Convert midnight IST to UTC. IST is UTC+05:30.
    return new Date(Date.UTC(year, monthIndex, day) - IST_OFFSET_MINUTES * 60000).toISOString();
}

function getCurrentMonthParts() {
    const p = getISTParts();
    return { year: p.year, month: p.month - 1 };
}

function shiftMonth(year, monthIndex, amount) {
    const date = new Date(Date.UTC(year, monthIndex + amount, 1));
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() };
}

function getMonthKey(year, monthIndex) {
    return `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
}

function getMonthLabel(year, monthIndex) {
    return new Date(Date.UTC(year, monthIndex, 1)).toLocaleDateString("en-IN", {
        month: "long",
        year: "numeric",
        timeZone: "UTC"
    });
}

function showNoReadings() {
    $("voltage").textContent = "-- V";
    $("current").textContent = "-- A";
    $("power").textContent = "-- W";
    $("motion").textContent = "--";
    $("readingTime").textContent = "--";
    $("lastUpdated").textContent = "Waiting for device data...";
    $("wastageAlert").classList.add("hidden");
}

async function checkUser() {
    const { data: { user }, error } = await supabase.auth.getUser();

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

function displayGreeting() {
    const name = currentUser.user_metadata?.full_name || "User";
    const hour = Number(new Intl.DateTimeFormat("en-IN", {
        timeZone: IST, hour: "2-digit", hourCycle: "h23"
    }).format(new Date()));

    let greeting;
    if (hour >= 4 && hour < 12) greeting = "Good Morning";
    else if (hour >= 12 && hour < 17) greeting = "Good Afternoon";
    else if (hour >= 17 && hour < 21) greeting = "Good Evening";
    else greeting = "Good Night";

    $("greeting").textContent = `${greeting}, ${name}!`;
    $("userEmail").textContent = currentUser.email || "";
}

async function loadSettings() {
    const { data, error } = await supabase
        .from("energy_settings")
        .select("*")
        .eq("user_id", currentUser.id)
        .maybeSingle();

    if (error) {
        console.error("Settings loading error:", error);
        showSettingsMessage("Could not load settings: " + error.message, true);
        return;
    }

    if (data) {
        settings = {
            monthly_budget: Number(data.monthly_budget ?? 1500),
            tariff_rate: Number(data.tariff_rate ?? 5),
            wastage_threshold_w: Number(data.wastage_threshold_w ?? 20),
            idle_timeout_minutes: Number(data.idle_timeout_minutes ?? 15)
        };
    }

    $("budgetInput").value = settings.monthly_budget;
    $("tariffInput").value = settings.tariff_rate;
    $("thresholdInput").value = settings.wastage_threshold_w;
    $("idleHoursInput").value = Math.floor(settings.idle_timeout_minutes / 60);
    $("idleMinutesInput").value = settings.idle_timeout_minutes % 60;
}

async function saveSettings(event) {
    event.preventDefault();

    const newSettings = {
        monthly_budget: Number($("budgetInput").value),
        tariff_rate: Number($("tariffInput").value),
        wastage_threshold_w: Number($("thresholdInput").value),
        idle_timeout_minutes:
            Number($("idleHoursInput").value || 0) * 60 +
            Number($("idleMinutesInput").value || 0)
    };

    if (Object.values(newSettings).some(v => !Number.isFinite(v) || v < 0)) {
        showSettingsMessage("Please enter valid non-negative numbers.", true);
        return;
    }

    const idleHours = Number($("idleHoursInput").value);
    const idleMinutes = Number($("idleMinutesInput").value);
    if (!Number.isInteger(idleHours) || idleHours < 0 || idleHours > 24 ||
        !Number.isInteger(idleMinutes) || idleMinutes < 0 || idleMinutes > 59 ||
        newSettings.idle_timeout_minutes < 1 ||
        newSettings.idle_timeout_minutes > 1440) {
        showSettingsMessage("Timeout must be between 1 minute and 24 hours. Enter hours from 0–24 and minutes from 0–59.", true);
        return;
    }

    const { error } = await supabase
        .from("energy_settings")
        .upsert({
            user_id: currentUser.id,
            ...newSettings,
            updated_at: new Date().toISOString()
        }, { onConflict: "user_id" });

    if (error) {
        console.error("Settings save error:", error);
        showSettingsMessage("Could not save settings: " + error.message, true);
        return;
    }

    settings = newSettings;
    showSettingsMessage("Settings saved successfully. New timeout applies to subsequent device readings.");
    await updateDashboard();
}

// Fetch all rows in a time interval in pages. This avoids the 500-row
// limitation in the previous version and supports a complete day's history.
async function fetchReadingsBetween(startISO, endISO) {
    const allRows = [];
    let offset = 0;

    while (true) {
        const { data, error } = await supabase
            .from("energy_readings")
            .select("id, voltage, current, power, energy_kwh, motion, created_at, device_id")
            .eq("user_id", currentUser.id)
            .gte("created_at", startISO)
            .lt("created_at", endISO)
            .order("created_at", { ascending: true })
            .range(offset, offset + QUERY_PAGE_SIZE - 1);

        if (error) throw error;

        const rows = data || [];
        allRows.push(...rows);

        if (rows.length < QUERY_PAGE_SIZE) break;
        offset += QUERY_PAGE_SIZE;
    }

    return allRows;
}

async function fetchAllEnergyRows(startISO, endISO) {
    const allRows = [];
    let offset = 0;

    while (true) {
        const { data, error } = await supabase
            .from("energy_readings")
            .select("created_at, energy_kwh")
            .eq("user_id", currentUser.id)
            .gte("created_at", startISO)
            .lt("created_at", endISO)
            .order("created_at", { ascending: true })
            .range(offset, offset + QUERY_PAGE_SIZE - 1);

        if (error) throw error;

        const rows = data || [];
        allRows.push(...rows);

        if (rows.length < QUERY_PAGE_SIZE) break;
        offset += QUERY_PAGE_SIZE;
    }

    return allRows;
}

async function loadMotionHistory() {
    const [motionResult, firstResult] = await Promise.all([
        supabase.from("energy_readings")
            .select("created_at")
            .eq("user_id", currentUser.id)
            .eq("motion", true)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
        supabase.from("energy_readings")
            .select("created_at")
            .eq("user_id", currentUser.id)
            .order("created_at", { ascending: true })
            .limit(1)
            .maybeSingle()
    ]);

    if (motionResult.error || firstResult.error) {
        console.error("Motion history error:", motionResult.error || firstResult.error);
        motionHistoryAvailable = false;
        return;
    }

    lastMotionAt = motionResult.data?.created_at || null;
    firstReadingAt = firstResult.data?.created_at || null;
    motionHistoryAvailable = true;
}

async function loadTodayReadings() {
    const todayKey = getISTDateKey(new Date());
    currentISTDayKey = todayKey;

    const [year, month, day] = todayKey.split("-").map(Number);
    const startISO = istMidnightISO(year, month - 1, day);
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    const endISO = istMidnightISO(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate());

    try {
        const rows = await fetchReadingsBetween(startISO, endISO);
        readings = rows.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        await loadMotionHistory();
        updateHistory();
        await updateDashboard();
    } catch (error) {
        console.error("Today's reading load error:", error);
        $("lastUpdated").textContent = "Unable to load today's readings.";
        $("historyBody").innerHTML = "<tr><td colspan=\"6\">Could not load today's readings.</td></tr>";
    }
}

async function loadCalendarData() {
    const current = getCurrentMonthParts();
    calendarMonths = [
        shiftMonth(current.year, current.month, -2),
        shiftMonth(current.year, current.month, -1),
        current
    ];

    const oldest = calendarMonths[0];
    const startISO = istMidnightISO(oldest.year, oldest.month, 1);
    const nextMonth = shiftMonth(current.year, current.month, 1);
    const endISO = istMidnightISO(nextMonth.year, nextMonth.month, 1);

    try {
        const rows = await fetchAllEnergyRows(startISO, endISO);
        calendarUsage = new Map();

        for (const row of rows) {
            const key = getISTDateKey(new Date(row.created_at));
            calendarUsage.set(key, (calendarUsage.get(key) || 0) + Number(row.energy_kwh || 0));
        }

        renderCalendar();
        await updateEnergyAndBilling();
    } catch (error) {
        console.error("Calendar data error:", error);
        $("calendarGrid").innerHTML = '<p class="empty-state">Could not load calendar data. Check your Supabase read permissions.</p>';
    }
}

function renderCalendar() {
    const grid = $("calendarGrid");
    grid.innerHTML = "";

    const weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const todayKey = getISTDateKey(new Date());

    for (const month of calendarMonths) {
        const monthKey = getMonthKey(month.year, month.month);
        const firstWeekday = new Date(Date.UTC(month.year, month.month, 1)).getUTCDay();
        const daysInMonth = new Date(Date.UTC(month.year, month.month + 1, 0)).getUTCDate();

        let monthTotal = 0;
        let daysWithData = 0;
        for (let day = 1; day <= daysInMonth; day++) {
            const key = `${monthKey}-${String(day).padStart(2, "0")}`;
            if (calendarUsage.has(key)) {
                monthTotal += calendarUsage.get(key);
                daysWithData++;
            }
        }

        const card = document.createElement("article");
        card.className = "calendar-month";

        const heading = document.createElement("h3");
        heading.textContent = getMonthLabel(month.year, month.month);
        card.appendChild(heading);

        const total = document.createElement("p");
        total.className = "month-total";
        total.textContent = daysWithData
            ? `${monthTotal.toFixed(6)} kWh recorded · ${daysWithData} day(s) with readings`
            : "No recorded energy data";
        card.appendChild(total);

        const table = document.createElement("table");
        table.className = "calendar-table";

        const thead = document.createElement("thead");
        const headerRow = document.createElement("tr");
        weekdayNames.forEach(name => {
            const th = document.createElement("th");
            th.textContent = name;
            headerRow.appendChild(th);
        });
        thead.appendChild(headerRow);
        table.appendChild(thead);

        const tbody = document.createElement("tbody");
        let day = 1;

        for (let week = 0; week < 6 && day <= daysInMonth; week++) {
            const tr = document.createElement("tr");

            for (let weekday = 0; weekday < 7; weekday++) {
                const td = document.createElement("td");

                if ((week === 0 && weekday < firstWeekday) || day > daysInMonth) {
                    tr.appendChild(td);
                    continue;
                }

                const dateKey = `${monthKey}-${String(day).padStart(2, "0")}`;
                const hasData = calendarUsage.has(dateKey);
                const isFuture = dateKey > todayKey;
                const button = document.createElement("button");

                button.type = "button";
                button.className = "calendar-day";
                button.disabled = isFuture || !hasData;

                if (hasData) button.classList.add("has-data");
                else button.classList.add("no-data");
                if (selectedDayKey === dateKey) button.classList.add("selected");

                const dayNumber = document.createElement("span");
                dayNumber.textContent = String(day);
                button.appendChild(dayNumber);

                if (hasData) {
                    const units = document.createElement("span");
                    units.className = "day-units";
                    units.textContent = calendarUsage.get(dateKey).toFixed(4);
                    button.appendChild(units);
                }

                if (hasData) {
                    button.title = `${dateKey}: ${calendarUsage.get(dateKey).toFixed(6)} kWh`;
                    button.addEventListener("click", () => selectCalendarDay(dateKey));
                }

                td.appendChild(button);
                tr.appendChild(td);
                day++;
            }

            tbody.appendChild(tr);
        }

        table.appendChild(tbody);
        card.appendChild(table);
        grid.appendChild(card);
    }
}

function selectCalendarDay(dateKey) {
    selectedDayKey = dateKey;
    const usage = calendarUsage.get(dateKey);

    $("selectedDaySummary").textContent =
        `${formatCalendarDate(dateKey)} — ${Number(usage).toFixed(6)} kWh recorded.`;

    renderCalendar();
}

function formatCalendarDate(dateKey) {
    const [year, month, day] = dateKey.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-IN", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC"
    });
}

async function updateEnergyAndBilling() {
    const nowParts = getISTParts();
    const todayKey = getISTDateKey(new Date());
    const monthKey = getMonthKey(nowParts.year, nowParts.month - 1);

    const todayUnits = readings.reduce((sum, row) => sum + Number(row.energy_kwh || 0), 0);
    let monthUnits = 0;

    for (const [dateKey, units] of calendarUsage.entries()) {
        if (dateKey.startsWith(monthKey + "-")) monthUnits += units;
    }

    // During the short interval before calendar refresh, include today's data
    // from the loaded telemetry list if the calendar has not yet got today's key.
    if (!calendarUsage.has(todayKey) && readings.length) {
        // Do not invent a value: sum only the actual readings already loaded.
        monthUnits += todayUnits;
    }

    $("todayEnergy").textContent = todayUnits.toFixed(6) + " kWh";
    $("monthEnergy").textContent = monthUnits.toFixed(6) + " kWh";

    const currentBill = monthUnits * settings.tariff_rate;
    const daysElapsed = nowParts.day;
    const daysInMonth = new Date(Date.UTC(nowParts.year, nowParts.month, 0)).getUTCDate();
    const projectedBill = daysElapsed > 0 ? (currentBill / daysElapsed) * daysInMonth : 0;

    $("currentBill").textContent = money(currentBill);
    $("projectedBill").textContent = money(projectedBill);
    $("budgetText").textContent = "Monthly budget: " + money(settings.monthly_budget);

    const percentage = settings.monthly_budget > 0
        ? Math.min((projectedBill / settings.monthly_budget) * 100, 100)
        : 0;
    $("budgetFill").style.width = percentage + "%";

    const budgetExceeded = settings.monthly_budget > 0 && projectedBill >= settings.monthly_budget;
    $("budgetAlert").classList.toggle("hidden", !budgetExceeded);
}

function updateWastageAlert() {
    const alert = $("wastageAlert");

    if (!readings.length || !motionHistoryAvailable) {
        alert.classList.add("hidden");
        return;
    }

    const latest = readings[0];
    const readingAge = Date.now() - new Date(latest.created_at).getTime();

    if (readingAge > 60000 || Number(latest.power || 0) <= settings.wastage_threshold_w) {
        alert.classList.add("hidden");
        return;
    }

    const noMotionStart = lastMotionAt
        ? new Date(lastMotionAt).getTime()
        : firstReadingAt ? new Date(firstReadingAt).getTime() : null;

    if (!noMotionStart) {
        alert.classList.add("hidden");
        return;
    }

    const idleDuration = Date.now() - noMotionStart;
    const required = settings.idle_timeout_minutes * 60 * 1000;
    alert.classList.toggle("hidden", idleDuration < required);
}

function getHistoryIntervalMilliseconds() {
    const value = Math.max(1, Number(historyIntervalValue) || 1);
    return value * (historyIntervalUnit === "hours" ? 60 : 1) * 60 * 1000;
}

function getHistoryIntervalLabel() {
    const unit = historyIntervalUnit === "hours" ? "hour" : "minute";
    return `${historyIntervalValue} ${unit}${Number(historyIntervalValue) === 1 ? "" : "s"}`;
}

function loadHistoryDisplayPreference() {
    const valueInput = $("historyIntervalValue");
    const unitInput = $("historyIntervalUnit");
    const storageKey = `energyHistoryInterval:${currentUser.id}`;

    try {
        const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
        if (saved && Number.isFinite(Number(saved.value)) &&
            Number(saved.value) >= 1 &&
            ["minutes", "hours"].includes(saved.unit)) {
            historyIntervalValue = Number(saved.value);
            historyIntervalUnit = saved.unit;
        }
    } catch (error) {
        console.warn("Could not load telemetry display preference:", error);
    }

    valueInput.value = historyIntervalValue;
    unitInput.value = historyIntervalUnit;
    valueInput.max = historyIntervalUnit === "hours" ? "24" : "1440";
}

function saveHistoryDisplayPreference() {
    const value = Number($("historyIntervalValue").value);
    const unit = $("historyIntervalUnit").value;
    const maximum = unit === "hours" ? 24 : 1440;

    if (!Number.isInteger(value) || value < 1 || value > maximum) {
        $("historyIntervalValue").setCustomValidity(
            `Enter a whole number between 1 and ${maximum}.`
        );
        $("historyIntervalValue").reportValidity();
        return;
    }

    $("historyIntervalValue").setCustomValidity("");
    historyIntervalValue = value;
    historyIntervalUnit = unit;
    $("historyIntervalValue").max = String(maximum);

    try {
        localStorage.setItem(
            `energyHistoryInterval:${currentUser.id}`,
            JSON.stringify({ value, unit })
        );
    } catch (error) {
        console.warn("Could not save telemetry display preference:", error);
    }

    updateHistory();
}

function aggregateHistoryReadings() {
    if (!readings.length) return [];

    const [year, month, day] = currentISTDayKey.split("-").map(Number);
    const dayStart = Date.parse(istMidnightISO(year, month - 1, day));
    const intervalMs = getHistoryIntervalMilliseconds();
    const buckets = new Map();

    for (const reading of readings) {
        const timestamp = new Date(reading.created_at).getTime();
        if (!Number.isFinite(timestamp) || timestamp < dayStart) continue;

        const bucketStart = dayStart +
            Math.floor((timestamp - dayStart) / intervalMs) * intervalMs;

        let bucket = buckets.get(bucketStart);
        if (!bucket) {
            bucket = {
                bucketStart,
                count: 0,
                voltageTotal: 0,
                currentTotal: 0,
                powerTotal: 0,
                energyTotal: 0,
                motion: false
            };
            buckets.set(bucketStart, bucket);
        }

        bucket.count++;
        bucket.voltageTotal += Number(reading.voltage || 0);
        bucket.currentTotal += Number(reading.current || 0);
        bucket.powerTotal += Number(reading.power || 0);
        bucket.energyTotal += Number(reading.energy_kwh || 0);
        bucket.motion = bucket.motion || reading.motion === true;
    }

    return [...buckets.values()]
        .map(bucket => ({
            ...bucket,
            voltage: bucket.voltageTotal / bucket.count,
            current: bucket.currentTotal / bucket.count,
            power: bucket.powerTotal / bucket.count
        }))
        .sort((a, b) => b.bucketStart - a.bucketStart);
}

function updateHistory() {
    const body = $("historyBody");
    body.innerHTML = "";

    const allBuckets = aggregateHistoryReadings();
    const visibleBuckets = allBuckets.slice(0, 30);
    const intervalLabel = getHistoryIntervalLabel();

    $("historyCount").textContent =
        `${visibleBuckets.length} interval(s) shown · ${intervalLabel}` +
        (allBuckets.length > 30 ? ` · latest 30 of ${allBuckets.length}` : "");
    $("historyDateLabel").textContent =
        `Readings recorded on ${formatCalendarDate(currentISTDayKey)} (IST), grouped into ${intervalLabel} intervals.`;

    if (!readings.length) {
        body.innerHTML = '<tr><td colspan="7">No readings recorded today.</td></tr>';
        return;
    }

    if (!visibleBuckets.length) {
        body.innerHTML = '<tr><td colspan="7">No readings available for the selected interval.</td></tr>';
        return;
    }

    for (const bucket of visibleBuckets) {
        const row = document.createElement("tr");
        const endTime = Math.min(
            bucket.bucketStart + getHistoryIntervalMilliseconds(),
            Date.now()
        );
        const values = [
            `${formatTime(new Date(bucket.bucketStart))} – ${formatTime(new Date(endTime))}`,
            bucket.count.toLocaleString("en-IN"),
            bucket.voltage.toFixed(2) + " V",
            bucket.current.toFixed(3) + " A",
            bucket.power.toFixed(2) + " W",
            bucket.motion ? "Detected" : "Not detected",
            bucket.energyTotal.toFixed(6) + " kWh"
        ];

        for (const value of values) {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.appendChild(cell);
        }
        body.appendChild(row);
    }
}

function updateChart() {
    const canvas = $("energyChart");
    if (!window.Chart) {
        console.error("Chart.js has not loaded.");
        return;
    }

    // Use the latest 100 samples from today's full dataset for chart clarity.
    const chartReadings = [...readings].reverse().slice(-100);
    const labels = chartReadings.map(row => formatTime(row.created_at));
    const powerValues = chartReadings.map(row => Number(row.power || 0));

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
                    tension: 0.3,
                    pointRadius: 0
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: { intersect: false, mode: "index" },
                scales: {
                    y: { beginAtZero: true, title: { display: true, text: "Power (Watts)" } },
                    x: { title: { display: true, text: "Reading Time (IST)" } }
                }
            }
        });
        return;
    }

    chart.data.labels = labels;
    chart.data.datasets[0].data = powerValues;
    chart.update("none");
}

async function loadWastageHistory() {
    const container = $("wastageHistory");

    const { data, error } = await supabase
        .from("energy_wastage_alerts")
        .select("id, device_id, started_at, resolved_at, is_active, power_at_detection, idle_timeout_minutes, email_sent_at, recipient_email")
        .eq("user_id", currentUser.id)
        .order("started_at", { ascending: false })
        .limit(5);

    if (error) {
        console.error("Wastage history load error:", error);
        container.innerHTML = '<p class="empty-state">Could not load wastage history. Check the table and its SELECT policy.</p>';
        return;
    }

    container.innerHTML = "";

    if (!data || data.length === 0) {
        container.innerHTML = '<p class="empty-state">No energy wastage incidents recorded yet.</p>';
        return;
    }

    for (const incident of data) {
        const item = document.createElement("article");
        item.className = "wastage-item";

        const details = document.createElement("div");
        const heading = document.createElement("h3");
        heading.textContent = `Detected: ${formatDateTime(incident.started_at)}`;
        details.appendChild(heading);

        const meta = document.createElement("div");
        meta.className = "wastage-meta";

        const fields = [
            `Power: ${Number(incident.power_at_detection ?? 0).toFixed(2)} W`,
            `Idle timeout: ${Number(incident.idle_timeout_minutes ?? settings.idle_timeout_minutes)} min`,
            `Device: ${incident.device_id || "ESP32"}`
        ];

        for (const field of fields) {
            const span = document.createElement("span");
            span.textContent = field;
            meta.appendChild(span);
        }
        details.appendChild(meta);

        const email = document.createElement("p");
        email.className = "email-status";
        email.textContent = incident.email_sent_at
            ? `Email alert accepted by Resend: ${formatDateTime(incident.email_sent_at)}${incident.recipient_email ? " · " + incident.recipient_email : ""}`
            : "Email alert: Not recorded as sent";
        details.appendChild(email);

        const status = document.createElement("span");
        status.className = `incident-status ${incident.is_active ? "active" : "resolved"}`;
        status.textContent = incident.is_active ? "Active" : "Resolved";

        item.appendChild(details);
        item.appendChild(status);
        container.appendChild(item);
    }
}

async function updateDashboard() {
    if (!readings.length) {
        setDeviceStatus(false);
        showNoReadings();
    } else {
        const latest = readings[0];
        const readingAge = Date.now() - new Date(latest.created_at).getTime();
        setDeviceStatus(readingAge <= 60000);

        $("lastUpdated").textContent = "Last update: " + formatDateTime(latest.created_at);
        $("readingTime").textContent = formatTime(latest.created_at);
        $("voltage").textContent = Number(latest.voltage || 0).toFixed(2) + " V";
        $("current").textContent = Number(latest.current || 0).toFixed(3) + " A";
        $("power").textContent = Number(latest.power || 0).toFixed(2) + " W";
        $("motion").textContent = latest.motion ? "Detected" : "Not detected";
    }

    await updateEnergyAndBilling();
    updateWastageAlert();
    updateHistory();
    updateChart();
}

function addIncomingReading(newReading) {
    if (!newReading || !newReading.id) return;

    const readingDay = getISTDateKey(new Date(newReading.created_at));
    if (readingDay !== currentISTDayKey) return;

    if (readings.some(row => String(row.id) === String(newReading.id))) return;

    readings.push(newReading);
    readings.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    const dayKey = getISTDateKey(new Date(newReading.created_at));
    calendarUsage.set(
        dayKey,
        (calendarUsage.get(dayKey) || 0) + Number(newReading.energy_kwh || 0)
    );

    if (newReading.motion === true) {
        lastMotionAt = newReading.created_at;
        motionHistoryAvailable = true;
    } else if (!motionHistoryAvailable && !firstReadingAt) {
        firstReadingAt = newReading.created_at;
    }

    renderCalendar();
    updateDashboard();
}

function subscribeToReadings() {
    supabase
        .channel("energy-readings-" + currentUser.id)
        .on("postgres_changes", {
            event: "INSERT",
            schema: "public",
            table: "energy_readings",
            filter: "user_id=eq." + currentUser.id
        }, (payload) => {
            addIncomingReading(payload.new);
            // Recalculate the monthly summary from the actual stored rows.
            loadCalendarData();
        })
        .subscribe(status => console.log("Realtime status:", status));

    supabase
        .channel("wastage-alerts-" + currentUser.id)
        .on("postgres_changes", {
            event: "*",
            schema: "public",
            table: "energy_wastage_alerts",
            filter: "user_id=eq." + currentUser.id
        }, () => loadWastageHistory())
        .subscribe(status => console.log("Wastage realtime status:", status));
}

async function checkForNewReadings() {
    const todayKey = getISTDateKey(new Date());

    if (todayKey !== currentISTDayKey) {
        await handleISTDayChange();
        return;
    }

    const { data, error } = await supabase
        .from("energy_readings")
        .select("id, voltage, current, power, energy_kwh, motion, created_at, device_id")
        .eq("user_id", currentUser.id)
        .order("created_at", { ascending: false })
        .limit(10);

    if (error) {
        console.error("Latest reading refresh error:", error);
        return;
    }

    (data || []).forEach(addIncomingReading);
    updateWastageAlert();
}

async function handleISTDayChange() {
    const newKey = getISTDateKey(new Date());
    if (newKey === currentISTDayKey) return;

    currentISTDayKey = newKey;
    selectedDayKey = null;
    $("selectedDaySummary").textContent = "Select a date to view its recorded energy usage.";

    await loadTodayReadings();
    await loadCalendarData();
}

function scheduleMidnightCheck() {
    if (midnightTimer) clearInterval(midnightTimer);
    midnightTimer = setInterval(() => {
        if (getISTDateKey(new Date()) !== currentISTDayKey) {
            handleISTDayChange();
        }
    }, 15000);
}

async function initializeDashboard() {
    try {
        const authenticated = await checkUser();
        if (!authenticated) return;

        displayGreeting();

        $("settingsForm").addEventListener("submit", saveSettings);
        $("logoutButton").addEventListener("click", logout);

        loadHistoryDisplayPreference();
        $("historyIntervalValue").addEventListener("change", saveHistoryDisplayPreference);
        $("historyIntervalUnit").addEventListener("change", () => {
            const maximum = $("historyIntervalUnit").value === "hours" ? 24 : 1440;
            const input = $("historyIntervalValue");
            input.max = String(maximum);
            if (Number(input.value) > maximum) input.value = String(maximum);
            saveHistoryDisplayPreference();
        });

        await loadSettings();
        await Promise.all([
            loadTodayReadings(),
            loadCalendarData(),
            loadWastageHistory()
        ]);

        subscribeToReadings();
        scheduleMidnightCheck();

        refreshTimer = setInterval(async () => {
            if (isRefreshing) return;
            isRefreshing = true;
            try {
                await checkForNewReadings();
                await loadWastageHistory();
            } finally {
                isRefreshing = false;
            }
        }, 15000);

    } catch (error) {
        console.error("Dashboard initialization failed:", error);
        $("lastUpdated").textContent = "Dashboard initialization failed. Check Console.";
    }
}

initializeDashboard();
