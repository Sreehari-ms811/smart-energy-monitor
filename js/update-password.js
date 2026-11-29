
import { supabase } from "./supabase.js";

const form = document.getElementById("updateForm");
const button = document.getElementById("updateBtn");
const message = document.getElementById("authMessage");

let recoverySessionReady = false;

async function initializeRecovery() {
    const { data: { session } } = await supabase.auth.getSession();

    if (session) {
        recoverySessionReady = true;
        return;
    }

    // Supabase may deliver a recovery event after the page loads.
    supabase.auth.onAuthStateChange((event, session) => {
        if (event === "PASSWORD_RECOVERY" && session) {
            recoverySessionReady = true;
        }
    });
}

await initializeRecovery();

form.addEventListener("submit", async event => {
    event.preventDefault();

    const password = document.getElementById("password").value;
    const confirmPassword =
        document.getElementById("confirmPassword").value;

    if (password.length < 8) {
        message.textContent = "Password must be at least 8 characters.";
        message.className = "message error";
        return;
    }

    if (password !== confirmPassword) {
        message.textContent = "Passwords do not match.";
        message.className = "message error";
        return;
    }

    if (!recoverySessionReady) {
        message.textContent =
            "Your reset link is invalid or expired. Please request a new one.";
        message.className = "message error";
        return;
    }

    button.disabled = true;
    button.textContent = "Updating...";

    const { error } = await supabase.auth.updateUser({ password });

    if (error) {
        message.textContent = error.message;
        message.className = "message error";
        button.disabled = false;
        button.textContent = "Update Password";
        return;
    }

    message.textContent = "Password updated successfully! Please log in.";
    message.className = "message success";

    await supabase.auth.signOut();
    button.textContent = "Updated";
});
