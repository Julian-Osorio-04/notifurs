import { createClient } from "npm:@supabase/supabase-js@2";

// Dominio permitido para solicitudes desde la interfaz desplegada.
const allowedOrigin = "https://notifurs.netlify.app";

Deno.serve(async (req) => {
  // Prepara CORS y gestiona las solicitudes preflight del navegador.
  const origin = req.headers.get("Origin") || "";
  const corsHeaders = {
    "Access-Control-Allow-Origin":
      origin === allowedOrigin ? allowedOrigin : "https://notifurs.netlify.app",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };

  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Method not allowed" }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  // Verifica que la función tenga acceso a las variables de configuración necesarias.
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return new Response(
      JSON.stringify({ error: "Configuración del servidor incompleta" }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  // Normaliza las credenciales recibidas desde el cliente.
  const body = await req.json().catch(() => null);
  const email = String(body?.email || "").trim().toLowerCase();
  const password = String(body?.password || "");

  if (!email || !password) {
    return new Response(
      JSON.stringify({ error: "Correo y contraseña requeridos" }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  // El cliente administrativo consulta y registra el bloqueo por intentos fallidos.
  const admin = createClient(supabaseUrl, serviceRoleKey);
  const { data: lockStatus, error: lockError } = await admin.rpc(
    "check_login_lockout",
    { p_email: email },
  );

  if (lockError) {
    return new Response(
      JSON.stringify({ error: "No se pudo comprobar el bloqueo" }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  if (lockStatus?.locked) {
    const lockedUntil = new Date(lockStatus.locked_until);
    const minutes = Math.max(
      1,
      Math.ceil((lockedUntil.getTime() - Date.now()) / 60000),
    );
    return new Response(
      JSON.stringify({
        error: `Demasiados intentos fallidos. Intenta de nuevo en ${minutes} minuto(s).`,
        code: "LOGIN_LOCKED",
        locked_until: lockStatus.locked_until,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  // Autentica mediante el cliente público de Supabase.
  const authClient = createClient(supabaseUrl, anonKey);
  const { data, error } = await authClient.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    // Registra el intento fallido y comunica si produjo un bloqueo.
    const { data: failedStatus } = await admin.rpc(
      "record_failed_login",
      { p_email: email },
    );

    if (failedStatus?.locked) {
      return new Response(
        JSON.stringify({
          error: "Demasiados intentos fallidos. Tu cuenta está bloqueada por 20 minutos.",
          code: "LOGIN_LOCKED",
          locked_until: failedStatus.locked_until,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    return new Response(
      JSON.stringify({ error: error.message, code: "LOGIN_FAILED" }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  // Limpia el historial de intentos después de un inicio de sesión exitoso.
  await admin.rpc("reset_failed_logins", { p_email: email });

  // Devuelve la sesión creada al cliente para establecerla en el navegador.
  return new Response(
    JSON.stringify({
      session: data.session,
      user: data.user,
    }),
    { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
});
