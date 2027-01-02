# Configuración

Un archivo `alendly.json` convierte esta agenda genérica en la de alguien. El ejemplo completo está en [`config/ejemplo`](../config/ejemplo/alendly.json). Guarda el tuyo en un repositorio privado, con el logo y las tipografías al lado.

```sh
pnpm config:check mi-consultorio/alendly.json      # solo revisa el archivo
pnpm dev mi-consultorio/alendly.json               # lo prueba en tu computador
pnpm config:apply mi-consultorio/alendly.json      # lo carga en la base de DATABASE_URL
```

Aplicarlo otra vez no duplica nada:

- **Marca, textos, privacidad y quién entra al panel** siguen siempre al archivo.
- **Horario, reglas y límites** (`initial`) solo se cargan la primera vez. Después manda el panel. `--reset-rules` los devuelve a lo que dice el archivo.

## `settings`

| Campo                       | Qué es                                                                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `brand.name`                | El nombre en la página de reserva                                                                                                  |
| `brand.discreetName`        | El nombre en correos y calendario, donde otra persona puede leerlo. Sin la profesión                                               |
| `brand.logo`                | Un `.svg`, `.png` o `.webp` de menos de 400 KB                                                                                     |
| `brand.colors`              | `primary`, `onPrimary` (texto sobre el principal), `background`, `surface` (tarjetas) y `text`                                     |
| `brand.fonts`               | Opcional. `heading` y `body`, cada una con `family` y un `file` `.woff2`                                                           |
| `texts`                     | `welcome`, `privateWelcome` (enlace privado) y `afterBooking` (al terminar)                                                        |
| `support`                   | `whatsapp` (solo números, con el código del país), `whatsappMessage` y `email`                                                     |
| `emergency`                 | `text` y `phone`, para decir en cada página que la agenda no atiende emergencias                                                   |
| `privacy.policyUrl`         | La política de privacidad, en `https`                                                                                              |
| `privacy.consentText`       | El texto de la casilla que acepta quien reserva                                                                                    |
| `privacy.consentVersion`    | Cámbiala cada vez que cambie el texto o la dirección de la política. Cada versión aceptada queda guardada y no se puede reescribir |
| `privacy.minors`            | `guardian` deja que el representante legal reserve para una persona menor de edad. `not_accepted` quita esa opción                 |
| `privacy.retentionMonths`   | Meses después de la última cita en que se borran los datos de contacto                                                             |
| `mail.from`, `mail.replyTo` | Quién envía y quién recibe las respuestas. `from` usa un dominio verificado en Resend                                              |
| `mail.reminders`            | Minutos antes de la cita. `[1440]` es un recordatorio el día anterior                                                              |

## `hostname` y `forbiddenWords`

`hostname` solo hace falta cuando un mismo Worker atiende varias agendas: es la dirección de esta, como `agenda.midominio.com`. Con una sola, déjalo fuera: la dirección va en `PUBLIC_ORIGIN`, que cambia en cada ambiente.

`forbiddenWords` son palabras que el nombre discreto no puede llevar, como la profesión: la revisión falla si aparecen.

## `initial`

- `host`: nombre, correo (recibe los avisos), zona horaria y horario semanal, donde `1` es lunes.
- `host.googleAccounts`: las cuentas de Google que abren el panel, hasta 10. Si no lo escribes, es la de `host.email`. Tienen que ser de Gmail o de Google Workspace, porque de las demás Google no confirma el correo. Al quitar una cuenta y aplicar el archivo, su sesión se cierra.
- `eventTypes`: cada tipo de cita. `visibility` dice si se ofrece en la página pública, en el enlace privado o en las dos.
- `maxFutureBookings`: cuántas citas próximas puede tener una persona por cada entrada.

| Regla                                                 | Si no la escribes |
| ----------------------------------------------------- | ----------------- |
| `durationMin`                                         | Es obligatoria    |
| `stepMin`, cada cuánto se ofrece una hora             | 30 minutos        |
| `bufferBeforeMin`, `bufferAfterMin`, descanso         | 0                 |
| `minNoticeMin`, anticipación para reservar            | 1440 (24 horas)   |
| `changeNoticeMin`, anticipación para mover o cancelar | 1440 (24 horas)   |
| `maxDaysAhead`, hasta cuándo se ofrece                | 30 días           |
| `allowCompanion`, invitar a otra persona              | `false`           |
