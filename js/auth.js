
import { supabase, pageURL } from "./supabase.js";

const message = document.getElementById("message");

function showMessage(text, error = false) {
    if (!message) return;
    message.textContent = text;
    message.style.color = error ? "#c0392b" : "#176b45";
}

const loginForm = document.getElementById("loginForm");

if (loginForm) {
    loginForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        const email = document.getElementById("email").value.trim();
        const password = document.getElementById("password").value;

        showMessage("Signing in...");

        const { error } = await supabase.auth.signInWithPassword({
            email,
            password
        });

        if (error) {
            showMessage(error.message, true);
            return;
        }

        window.location.replace(pageURL("dashboard.html"));
    });
}

const signupForm = document.getElementById("signupForm");

if (signupForm) {
    signupForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        const fullName = document.getElementById("fullName").value.trim();
        const email = document.getElementById("email").value.trim();
        const password = document.getElementById("password").value;

        if (password.length < 8) {
            showMessage("Password must contain at least 8 characters.", true);
            return;
        }

        showMessage("Creating your account...");

        const { data, error } = await supabase.auth.signUp({
            email,
            password,
            options: {
                data: { full_name: fullName },
                emailRedirectTo: pageURL("index.html")
            }
        });

        if (error) {
            showMessage(error.message, true);
            return;
        }

        if (data.session) {
            window.location.replace(pageURL("dashboard.html"));
        } else {
            showMessage("Account created! Check your email to verify your account.");
        }
    });
}
