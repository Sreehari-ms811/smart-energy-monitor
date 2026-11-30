
import { supabase, pageURL } from "./supabase.js";

const form = document.getElementById("updateForm");
const message = document.getElementById("message");

let recoveryReady = false;

function show(text, error = false) {
    message.textContent = text;
    message.style.color = error ? "#c0392b" : "#176b45";
}

// Listen for the recovery session created by the email link.
supabase.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY" && session) {
        recoveryReady = true;
        show("Choose your new password.");
    }
});

const { data: { session } } = await supabase.auth.getSession();

if (session) {
    recoveryReady = true;
    show("Choose your new password.");
} else {
    show("Open this page using the password reset link in your email.", true);
}

form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const password = document.getElementById("password").value;
    const confirmPassword = document.getElementById("confirmPassword").value;

    if (!recoveryReady) {
        show("Your reset session is missing or expired. Request another link.", true);
        return;
    }

    if (password.length < 8) {
        show("Password must be at least 8 characters.", true);
        return;
    }

    if (password !== confirmPassword) {
        show("Passwords do not match.", true);
        return;
    }

    const { error } = await supabase.auth.updateUser({ password });

    if (error) {
        show(error.message, true);
        return;
    }

    await supabase.auth.signOut();
    show("Password updated successfully. Redirecting to login...");

    setTimeout(() => {
        window.location.replace(pageURL("index.html"));
    }, 1500);
});
