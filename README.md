# Sitio de Pía Santana Estay (Noirstweb)

Sitio estático (HTML/CSS/JS sin build) + Supabase (proyecto "Agenda Pía Santana", sa-east-1).

## Estructura
- `index.html`, `styles.css`, `script.js`: landing y agenda pública
- `config.js`: URL y clave publicable de Supabase
- `admin/`: panel de Pía (login con Supabase Auth)
- `confirmar/`: página a la que llegan los botones "Confirmo" / "Necesito cambiar la hora"
- `supabase/schema.sql`: tablas, RLS, funciones y cron (ya aplicado)
- `supabase/functions/correos/`: función de correos (ya desplegada)

## Automatización
pg_cron llama a la función `correos` cada hora. La función revisa la hora de Santiago:
- 08:00: resumen del día a los correos de la tabla `admins`
- 16:00: recordatorio a los pacientes de mañana con estado "pendiente"

Sin `RESEND_API_KEY` la función no envía nada y el panel muestra una vista previa de los correos.

## Pasos para dejarlo funcionando
1. Subir esta carpeta a un repo de la organización Noirstweb y conectarlo a Netlify.
2. Supabase > Authentication > Users > Add user: crear `pia@noirstweb.com` (o el correo que se use) con contraseña.
   Si el correo cambia, actualizar la tabla `admins`.
3. Supabase > Authentication > Sign In / Providers: desactivar "Allow new users to sign up".
4. Supabase > Authentication > URL Configuration: poner la URL de Netlify como Site URL.
5. Crear cuenta en Resend y una API key. Supabase > Edge Functions > Secrets:
   - `RESEND_API_KEY` = la key de Resend
   - `SITE_URL` (opcional) = solo si cambia la URL; por defecto usa https://pagina-psicologa-pias.netlify.app
   - `MAIL_FROM` = `Agenda Pía Santana <agenda@tudominio.cl>` (solo después de verificar el dominio en Resend)
   Mientras el dominio no esté verificado, Resend solo entrega a la dirección dueña de la cuenta.
