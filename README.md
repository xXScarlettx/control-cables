# Control de cables

Plataforma para controlar el préstamo o arriendo de equipos que usan 6 cables. Cada cable lleva una etiqueta QR (o una tarjeta NFC con el mismo link).

- **Encargado:** entra con correo y contraseña. Registra equipos, genera las etiquetas, presta con fotos de salida, revisa las devoluciones, da el OK o registra incidencias, y descarga la ficha PDF de cada préstamo.
- **Usuario:** escanea el QR de un cable, ingresa el código de préstamo y saca la foto de cada cable. La plataforma reconoce qué cable es leyendo el QR de la foto.

## Cómo está hecho

| Parte | Dónde vive |
| --- | --- |
| Página (`index.html`) | GitHub Pages |
| Base de datos y fotos | Supabase (plan gratis) |
| Reglas de seguridad y portal del usuario | `supabase/esquema.sql` |

La seguridad la revisa el servidor:

- Solo las cuentas de la tabla `encargados` pueden leer o cambiar equipos y préstamos. La primera cuenta que se crea queda como encargada; las siguientes no tienen acceso.
- El usuario no ve la base de datos. Entra a través de las funciones `portal_abrir`, `portal_foto` y `portal_enviar`, que revisan el código de préstamo. Después de 5 códigos incorrectos en 10 minutos, ese equipo se bloquea un rato.
- El usuario solo puede subir fotos nuevas a la carpeta `devoluciones/`.

## Instalar desde cero

1. Crea un proyecto en [Supabase](https://supabase.com).
2. En **SQL Editor**, pega y ejecuta `supabase/esquema.sql`.
3. En **Project Settings → API**, copia la URL del proyecto y la clave pública (anon o publishable) y pégalas al inicio del script de `index.html`, en `SUPABASE_URL` y `SUPABASE_KEY`.
4. En **Authentication → URL Configuration**, pon la dirección de la página como Site URL.
5. Sube `index.html` a un repositorio de GitHub y activa GitHub Pages (Settings → Pages → rama `main`).
6. Abre la página, entra a "Encargado" y crea tu cuenta. Esa queda como encargada.

La clave pública puede estar en la página sin problema: lo que protege los datos son las reglas del archivo SQL.
