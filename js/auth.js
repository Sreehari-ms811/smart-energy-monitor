
import { supabase } from "./supabase.js";

function showMessage(message, type = "error") {
    const element = document.getElementById("authMessage");
    if (!element) return;

    element.textContent = message;
    element.className = `message ${type}`;
}

// LOGIN
const loginForm = document.getElementById("loginForm");

if (loginForm) {
    loginForm.addEventListener("submit", async event => {
        event.preventDefault();

        const button = document.getElementById("loginBtn");
        button.disabled = true;
        button.textContent = "Signing in...";

        const email = document.getElementById("email").value.trim();
        const password = document.getElementById("password").value;

        const { data, error } = await supabase.auth.signInWithPassword({
            email,
            password
        });

        if (error) {
            showMessage(error.message);
            button.disabled = false;
            button.textContent = "Login";
            return;
        }

        window.location.replace("dashboard.html");
    });
}

// SIGNUP
const signupForm = document.getElementById("signupForm");

if (signupForm) {
    signupForm.addEventListener("submit", async event => {
        event.preventDefault();

        const button = document.getElementById("signupBtn");
        const email = document.getElementById("email").value.trim();
        const password = document.getElementById("password").value;
        const confirmPassword =
            document.getElementById("confirmPassword").value;

        if (password.length < 8) {
            showMessage("Password must contain at least 8 characters.");
            return;
        }

        if (password !== confirmPassword) {
            showMessage("Passwords do not match.");
            return;
        }

        button.disabled = true;
        button.textContent = "Creating account...";

        const { data, error } = await supabase.auth.signUp({
            email,
            password,
            options: {
                emailRedirectTo: window.location.origin + "/index.html"
            }
        });

        if (error) {
            showMessage(error.message);
            button.disabled = false;
            button.textContent = "Create Account";
            return;
        }

        if (data.session) {
            window.location.replace("dashboard.html");
        } else {
            showMessage(
                "Account created! Check your email to confirm your account.",
                "success"
            );
            button.disabled = false;
            button.textContent = "Create Account";
        }
    });
}
