
import { supabase } from "./supabase.js";

const {
    data: { session },
    error
} = await supabase.auth.getSession();

if (error || !session) {
    window.location.replace("index.html");
} else {
    // Initialize dashboard only after authentication succeeds.
    console.log("Authenticated:", session.user.email);
}
