import { createClient } from
    "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const SUPABASE_URL =
    "https://sszrpctifsuzsmrozvtj.supabase.co";

const SUPABASE_PUBLISHABLE_KEY =
    "sb_publishable_KRkqiJ_ovZ3S1hBCu0s4zw_S5gvK4WE";

export const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY
);

// Works with both localhost and your GitHub Pages repository URL.
export const BASE_PATH = new URL(".", window.location.href).href;

export function pageURL(page) {
    return new URL(page, BASE_PATH).href;
}
