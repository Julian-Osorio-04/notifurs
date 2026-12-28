import { createClient } from "npm:@supabase/supabase-js@2";

// Dominio permitido para solicitudes desde la aplicación desplegada.
const allowedOrigin = "https://notifurs.netlify.app";

// Construye los encabezados CORS compartidos por las respuestas de la función.
const corsHeaders = (origin: string) => ({
  "Access-Control-Allow-Origin":
    origin === allowedOrigin ? allowedOrigin : "https://notifurs.netlify.app",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
});

Deno.serve(async (req) => {
  // Responde a preflight y valida el método antes de procesar la solicitud.
  const origin = req.headers.get("Origin") || "";
  const headers = corsHeaders(origin);

  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers });
  }

  // Recupera la sesión del usuario que solicitó eliminar la cuenta.
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return new Response("Unauthorized", { status: 401, headers });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return new Response("Server configuration missing", { status: 500, headers });
  }

  // Crea un cliente con la sesión del usuario para validar su identidad.
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();

  if (userError || !user) {
    return new Response("Invalid session", { status: 401, headers });
  }

  // Ejecuta la limpieza de datos propia del usuario mediante una función de base de datos.
  const { error: cleanupError } =
    await userClient.rpc("delete_my_account_data");

  if (cleanupError) {
    return new Response(cleanupError.message, { status: 400, headers });
  }

  // Usa privilegios administrativos solo después de limpiar los datos.
  const admin = createClient(supabaseUrl, serviceRoleKey);
  const { error: deleteError } =
    await admin.auth.admin.deleteUser(user.id);

  if (deleteError) {
    return new Response(deleteError.message, { status: 400, headers });
  }

  // Confirma que el usuario fue eliminado.
  return new Response("Account deleted", { status: 200, headers });
});
