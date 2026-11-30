
import { supabase, pageURL } from "./supabase.js";

const form = document.getElementById("resetForm");
const message = document.getElementById("message");

form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = document.getElementById("email").value.trim();

    message.textContent = "Sending reset link...";
    message.style.color = "#176b45";

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: pageURL("update-password.html")
    });

    if (error) {
        message.textContent = error.message;
        message.style.color = "#c0392b";
        return;
    }

    message.textContent = "If an account exists for this email, a reset link has been sent.";
});
