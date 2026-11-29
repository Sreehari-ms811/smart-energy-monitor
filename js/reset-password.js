
import { supabase } from "./supabase.js";

const form = document.getElementById("resetForm");
const button = document.getElementById("resetBtn");
const message = document.getElementById("authMessage");

form.addEventListener("submit", async event => {
    event.preventDefault();

    const email = document.getElementById("email").value.trim();

    button.disabled = true;
    button.textContent = "Sending...";

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin + "/update-password.html"
    });

    message.textContent = error
        ? error.message
        : "If an account exists for that email, a reset link has been sent.";

    message.className = error
        ? "message error"
        : "message success";

    button.disabled = false;
    button.textContent = "Send Reset Link";
});
