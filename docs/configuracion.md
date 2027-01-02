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

| Campo                       | Qué es                                                                                                                                                                                                                                                          |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `brand.name`                | El nombre en la página de reserva                                                                                                                                                                                                                               |
| `brand.discreetName`        | El nombre en correos y calendario, donde otra persona puede leerlo. Sin la profesión                                                                                                                                                                            |
| `brand.logo`                | Un `.svg`, `.png`, `.jpg` o `.webp` de menos de 400 KB. No sale en los correos, porque puede revelar la profesión                                                                                                                                               |
| `brand.url`                 | Opcional. El sitio, en `https`: el nombre de cada página lleva allá                                                                                                                                                                                             |
| `brand.colors`              | `primary`, `onPrimary` (texto sobre el principal), `background`, `surface` (tarjetas), `text`                                                                                                                                                                   |
| `brand.fonts`               | Opcional. `heading` y `body`, cada una con `family` y un `file` `.woff2`                                                                                                                                                                                        |
| `googleOnly`                | `true` deja entrar y reservar solo con Google: sin código por correo ni datos escritos. Si no lo escribes, es `false`. Mira [abajo](#solo-con-google)                                                                                                           |
| `texts`                     | `welcome`, `privateWelcome` (enlace privado), `afterBooking` (al terminar), `returning` (la pregunta sobre el botón de Google, para quien vuelve), `clients` (cómo llama el panel a quienes vienen, en plural) e `invitation`. Mira [abajo](#quienes-ya-venían) |
| `support`                   | `whatsapp` (solo números, con el código del país), `whatsappMessage`, `whatsappLabel` (lo que dice el enlace) y `email`                                                                                                                                         |
| `whatNext`                  | Opcional. Lo que sigue después de reservar, por el `slug` de cada tipo de cita: `intro`, `title` y de uno a cinco `steps`. Sale al terminar y en la confirmación                                                                                                |
| `emergency`                 | `text` y `phones` (hasta tres, cada uno con `label` y `number`, que salen como botones), para decir en cada página que la agenda no atiende emergencias                                                                                                         |
| `privacy.policyUrl`         | La política de privacidad, en `https`                                                                                                                                                                                                                           |
| `privacy.consentText`       | El texto de la casilla que acepta quien reserva                                                                                                                                                                                                                 |
| `privacy.consentVersion`    | Cámbiala cada vez que cambie el texto o la dirección de la política. Cada versión aceptada queda guardada y no se puede reescribir                                                                                                                              |
| `privacy.minors`            | `guardian` deja que el representante legal reserve para una persona menor de edad. Se pregunta con la primera cita: las siguientes son para la misma persona, salvo las que admiten acompañante. `not_accepted` quita esa opción                                |
| `privacy.retentionMonths`   | Meses después de la última cita en que se borran los datos de contacto                                                                                                                                                                                          |
| `mail.from`, `mail.replyTo` | Quién envía y quién recibe las respuestas. `from` usa un dominio verificado en Resend                                                                                                                                                                           |
| `mail.reminders`            | Minutos antes de la cita, hasta tres. Deja uno más largo que `changeNoticeMin`: después de ese plazo el correo ya no puede ofrecer el cambio                                                                                                                    |
| `mail.texts`                | Opcional. Las palabras de cada correo. Mira [abajo](#los-correos)                                                                                                                                                                                               |
| `mail.signature`            | Opcional. `farewell` y `name`                                                                                                                                                                                                                                   |
| `mail.footer`               | Opcional. La última línea de lo que recibe quien reserva                                                                                                                                                                                                        |

### Solo con Google

Con `"googleOnly": true`, el servidor no manda códigos, no recibe reservas de quien no ha entrado con Google y deja de reconocer a quien entró con un código. El enlace de cada correo sigue abriendo su cita, para verla, moverla o cancelarla.

- Sirve cualquier cuenta de Google, también una con correo de Hotmail, Outlook o de una empresa.
- No hace falta Turnstile.
- Quien abre la página dentro de Instagram o Facebook tiene que pasarla al navegador: ahí Google no deja entrar.
- Si Google falla, nadie puede reservar. Con `false`, y aplicando el archivo otra vez, vuelven el formulario y el código.

### Quienes ya venían

Cuando abres la agenda, ella no conoce a quienes ya atiendes: entrarían como personas nuevas. Anótalos en el panel, con su nombre y su celular o su correo, y envíale a cada uno su enlace personal. Con él entran una vez, y desde ahí reservan como clientes.

- El mensaje que acompaña al enlace es `texts.invitation`. Lleva `{enlace}` y puede llevar `{nombre}`. No digas en él la profesión.
- El enlace es de una sola persona. Después de usarlo, solo sirve con la misma cuenta.
- Si anotas el correo con el que entra, queda reconocido también sin el enlace.
- Una cuenta es una persona. Quien trae a dos menores, o viene para sí y además trae a un menor, necesita una cuenta para cada uno.
- Tu política de privacidad tiene que decir que guardas esos datos en la agenda. Se borran con los mismos `retentionMonths`.

### Los correos

Cada correo trae la fecha, los botones y los plazos. En `mail.texts` puedes cambiar su `subject`, su `title` y su `intro`, con `{nombre}` (el primer nombre), `{quien}` (el nombre discreto), `{fecha}` y `{hora}`:

```json
"texts": { "movedByHost": { "title": "{nombre}, tuve que mover nuestra cita" } }
```

| Correo                       | Cuándo sale                                  |
| ---------------------------- | -------------------------------------------- |
| `booked`                     | Al reservar                                  |
| `reminder`                   | Un recordatorio, si todavía se puede cambiar |
| `lastReminder`               | Un recordatorio, cuando ya pasó ese plazo    |
| `moved`, `movedByHost`       | Al mover la cita, según quién la movió       |
| `canceled`, `canceledByHost` | Al cancelarla, según quién la canceló        |
| `limit`                      | Al reservar otra vez con el máximo de citas  |
| `code`                       | Al pedir un código para entrar               |

Quien reserva puede escribir cualquier cosa en su nombre, y el correo le llega a otra persona. Por eso `{nombre}` solo sale si parece un nombre. Cuando no sale, su coma tampoco.

## `hostname` y `forbiddenWords`

`hostname` solo hace falta cuando un mismo Worker atiende varias agendas: es la dirección de esta, como `agenda.midominio.com`. Con una sola, déjalo fuera: la dirección va en `PUBLIC_ORIGIN`, que cambia en cada ambiente.

`forbiddenWords` son palabras que ningún correo puede llevar, como la profesión: la revisión falla si aparecen en el nombre discreto, en los textos de los correos, en la firma o en `whatNext`.

## `initial`

- `host`: nombre, correo (recibe los avisos), zona horaria y horario semanal, donde `1` es lunes.
- `host.googleAccounts`: las cuentas de Google que abren el panel, hasta 10. Si no lo escribes, es la de `host.email`. Tienen que ser de Gmail o de Google Workspace, porque de las demás Google no confirma el correo. Al quitar una cuenta y aplicar el archivo, su sesión se cierra.
- `eventTypes`: cada tipo de cita. `visibility` dice si se ofrece en la página pública (`public`), a quien ya es cliente (`private`) o a los dos. Un cliente es quien abre el enlace privado, o quien entra con Google o con un código y ya tuvo una cita. El primero de la lista sale elegido, con sus horas a la vista.
- `eventTypes[].page`: opcional. Le da a ese tipo de cita una página propia, en `/<page>`. Mira [abajo](#otro-servicio-en-su-propia-página).
- `maxFutureBookings`: cuántas citas próximas puede tener una persona nueva (`public`) y cuántas un cliente (`private`), en cada página.

| Regla                                                 | Si no la escribes |
| ----------------------------------------------------- | ----------------- |
| `durationMin`                                         | Es obligatoria    |
| `stepMin`, cada cuánto se ofrece una hora             | 30 minutos        |
| `bufferBeforeMin`, `bufferAfterMin`, descanso         | 0                 |
| `minNoticeMin`, anticipación para reservar            | 1440 (24 horas)   |
| `changeNoticeMin`, anticipación para mover o cancelar | 1440 (24 horas)   |
| `maxDaysAhead`, hasta cuándo se ofrece                | 30 días           |
| `allowCompanion`, invitar a otra persona              | `false`           |

### Otro servicio, en su propia página

Cuando ofreces algo aparte de lo que busca casi todo el mundo, como sesiones de equipo además de las individuales, ponle el mismo `page` a su primera cita y a su seguimiento:

```json
{ "slug": "primera-de-equipo", "page": "equipos", "visibility": ["public"], … },
{ "slug": "seguimiento-de-equipo", "page": "equipos", "visibility": ["private"], … }
```

- La página principal no lo menciona a quien no ha venido por él. Se reserva en `agenda.midominio.com/equipos`, que es la dirección que pones en tu sitio.
- Quien ya vino a una de esas citas encuentra ahí su seguimiento, y también de primero en la página principal, donde puede empezar lo otro como una persona nueva. Quien solo vino a las de la principal no ve ahí el otro servicio.
- Tiene su enlace privado y su límite de citas próximas. Al cambiar el enlace privado en el panel, cambian los de todas las páginas.
- Ningún correo lleva esa dirección, porque diría qué cita es.
