# Alendly

Agenda de citas de código abierto para profesionales que atienden por videollamada. Una persona elige hora y deja sus datos sin crear una cuenta; el profesional recibe la cita en su Google Calendar, con enlace de Meet.

Corre en un Worker de Cloudflare con una base de datos de Supabase. Para un consultorio alcanza el plan gratuito de los dos, y pasar al Pro de Supabase no cambia nada del código.

> Está en construcción. Todavía no hay una versión publicada.

## Qué hace

- **Reserva en tres pasos**, pensada para el celular: tipo de cita, hora y datos.
- **Nunca dos citas a la vez.** Lo garantiza la base de datos, no solo la página.
- **Lee tu Google Calendar** al momento: lo que ya tienes no se ofrece.
- **Mover y cancelar** con el enlace del correo, sin cuentas ni contraseñas.
- **Enlace privado** para quien ya viene a citas: confirma su correo con un código y no vuelve a escribir sus datos.
- **Panel** con citas, horario, días cerrados, tipos de cita y enlaces.

## Privacidad

Está hecha para consultas donde saber quién va ya es delicado.

- Nombre, correo, celular y enlace de la videollamada se guardan cifrados, con una llave que no está en la base de datos.
- La página responde igual si un correo ya tiene citas o no: nadie puede averiguar quién es cliente.
- Correos y eventos dicen «Cita con…» y nada más. No nombran la profesión ni el tipo de cita.
- Cada autorización guarda la versión del texto, la fecha y quién la dio. Los datos se borran solos después de 12 meses sin citas, o de los que decidas.
- No pregunta el motivo de la consulta y no tiene rastreadores.

## Probarla en tu computador

Necesitas Node 22.19 o más nuevo y pnpm 10. No hace falta ninguna cuenta ni instalar una base de datos: Google y el correo son simulados, y el Postgres local viene con el proyecto.

```sh
pnpm install
pnpm dev
```

| Dirección                   | Qué es                                                                     |
| --------------------------- | -------------------------------------------------------------------------- |
| http://localhost:8787       | La página de reserva de una profesional ficticia                           |
| http://localhost:8787/panel | Su panel. Entra con `profesional@example.com` y conecta el Google simulado |
| http://localhost:8788       | Los correos que «salieron», con los códigos y los enlaces                  |

`pnpm dev --fresh` empieza con la base vacía. `pnpm dev otra/alendly.json` usa otra configuración.

```sh
pnpm test        # motor, API y privacidad, contra un Postgres local
pnpm test:e2e    # los recorridos completos en un navegador
```

## Usarla

- [Instalación](docs/instalacion.md): publicarla en tus cuentas de Cloudflare y Supabase.
- [Configuración](docs/configuracion.md): marca, textos, tipos de cita y privacidad.
- [Arquitectura](docs/arquitectura.md): módulos, tablas, rutas y decisiones.

## Licencia

[MIT](LICENSE).
