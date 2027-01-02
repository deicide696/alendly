# Arquitectura de Alendly

Un solo Worker de Cloudflare atiende la página de reserva, el panel del profesional y la API. Los datos viven en Postgres, en un proyecto de Supabase. El mismo código sirve para el plan gratuito y para el Pro.

## Módulos

| Carpeta                | Qué hace                                                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared`           | Lo que usan el navegador y el Worker: el formato de la configuración (`config.ts`), el cálculo de cupos (`slots.ts`) y los tipos de la API (`api.ts`) |
| `src/worker/routes`    | Rutas públicas, de mis citas, del panel y de la conexión con Google                                                                                   |
| `src/worker/db`        | Todas las consultas a la base. Reservar, mover y cancelar son una sola transacción cada una                                                           |
| `src/worker/google`    | Conexión OAuth, horas ocupadas y eventos con Meet, sin librerías de Google                                                                            |
| `src/worker/mail`      | Textos de los correos y envío por Resend                                                                                                              |
| `src/worker/jobs.ts`   | La cola: lo que falta por hacer en Google y en el correo, con reintentos                                                                              |
| `src/worker/crypto.ts` | Cifrado, huellas de correo, códigos y enlaces firmados                                                                                                |
| `src/web`              | Página de reserva, mis citas y panel, en Preact                                                                                                       |
| `src/dev`              | Google y Resend simulados, y un Postgres local, para trabajar y probar sin cuentas                                                                    |
| `scripts`              | `dev.ts`, `migrate.ts`, `apply-config.ts` y `new-secrets.ts`                                                                                          |
| `tests`, `e2e`         | Pruebas contra un Postgres de verdad, y recorridos en un navegador                                                                                    |
| `config/ejemplo`       | Un profesional ficticio                                                                                                                               |
| `migrations`           | El esquema de la base                                                                                                                                 |

## Tablas

| Tabla                              | Qué guarda                                                              |
| ---------------------------------- | ----------------------------------------------------------------------- |
| `projects`                         | Un proyecto por cliente: dirección, marca, textos y límites de citas    |
| `project_files`                    | Logo y tipografías                                                      |
| `hosts`                            | El profesional: nombre, correo y zona horaria                           |
| `google_connections`               | La sesión de Google, cifrada, y los calendarios que bloquean cupos      |
| `schedule_rules`, `date_overrides` | Horario semanal y fechas con horario propio                             |
| `event_types`, `event_type_hosts`  | Tipos de cita, sus reglas y quién los atiende                           |
| `contacts`                         | Nombre, correo y celular, cifrados. Se buscan por una huella del correo |
| `bookings`                         | La cita. Fecha y estado en claro; lo demás, cifrado                     |
| `consent_texts`, `consents`        | Cada versión del texto de autorización, y quién autorizó cuál           |
| `access_codes`                     | Códigos de un solo uso, sin guardar el código                           |
| `jobs`                             | Tareas pendientes, solo con identificadores                             |
| `rate_limits`                      | Intentos por dirección o por correo, bajo una huella                    |

## Rutas

| Ruta                                               | Para qué                                                                      |
| -------------------------------------------------- | ----------------------------------------------------------------------------- |
| `POST /api/event-types`                            | Tipos de cita de la entrada pública, o de la privada con su enlace            |
| `POST /api/slots`                                  | Los cupos de un mes, agrupados por el día del cliente                         |
| `POST /api/bookings`                               | Reservar                                                                      |
| `POST /api/access/code`, `POST /api/access/verify` | Pedir un código y cambiarlo por una sesión corta                              |
| `GET /api/me`                                      | Mis citas                                                                     |
| `POST /api/manage`, `/move`, `/cancel`             | Ver, mover o cancelar una cita con el enlace del correo                       |
| `/api/panel/*`                                     | Citas, horario, tipos de cita, enlace privado, calendarios y borrado de datos |
| `/api/google/start`, `/api/google/callback`        | Conectar Google Calendar                                                      |

Leer tipos de cita y cupos es `POST` porque la petición puede llevar el código de un enlace, y en la dirección quedaría escrito en los registros.

Páginas: `/` (nuevos), `/privado#…` (quienes ya son clientes), `/citas`, `/cita#…` y `/panel`. Lo que va después de `#` no llega al servidor ni a sus registros.

## Decisiones

1. **Sin choques, en la base de datos.** Una restricción de exclusión de Postgres impide que un profesional tenga dos citas cruzadas, haga lo que haga el código. No depende de lo que se haya leído antes: si dos reservas llegan en el mismo instante, la segunda no entra.
2. **Reservar es una sola transacción.** Las reservas de un proyecto se escriben una por una, con un candado que dura lo que dura la transacción. Un `INSERT … SELECT` escoge a la persona en turno, comprueba el cupo y respeta el límite de citas. La autorización y las tareas pendientes entran con ella.
3. **La misma respuesta para todos.** Quien reserva desde la entrada pública lee siempre «Revisa tu correo». Si ese correo ya llegó a su límite de citas, no se crea otra: el cupo queda apartado dos horas, para que la página se comporte igual, y al buzón llega un aviso con la cita que ya tiene.
4. **Los datos escritos sin comprobar no cambian un contacto.** Quedan solo en esa cita. Un contacto se actualiza únicamente después de confirmar el correo con un código.
5. **Un solo secreto.** `ALENDLY_SECRET` da una llave distinta para cada uso (HKDF). Cada texto cifrado queda atado a su fila.
6. **El calendario se concilia, no se ordena.** Una tarea compara la cita con el evento de Google y lo crea, lo mueve o lo borra. Repetirla no duplica nada, porque el evento lleva el identificador de la cita. Si el profesional mueve o borra el evento en Google, Alendly lo nota al ir a enviar el recordatorio.
7. **Textos discretos.** Correos y eventos dicen «Cita con» y el nombre discreto de la marca. El tipo de cita no aparece en ninguno.
8. **Si Google no responde, no hay cupos.** Mostrar horarios sin saber qué está ocupado sería peor. Si la conexión se corta, el profesional recibe un correo y la página ofrece los otros medios de contacto.
9. **La configuración manda sobre la marca; el panel, sobre las reglas.** El archivo de cada cliente actualiza marca, textos y privacidad cada vez que se aplica. Horario y reglas se cargan solo la primera vez.
10. **Los robots pagan antes de entrar.** Reservar y pedir un código pasan por Turnstile y por límites de intentos. El límite de códigos es por conexión y correo, para que nadie pueda dejar sin entrar al dueño de un buzón. El código del panel tiene 8 números y el de los clientes, 6: detrás del panel están los datos de todos.
11. **Borrar es parte del diseño.** Una limpieza cada hora borra los datos de contacto cuando pasan los meses de `retentionMonths` desde la última cita. Quedan la fecha y la autorización, sin persona. El panel lo hace antes si alguien lo pide. Alendly no borra lo que ya salió de ella: los eventos del calendario y los correos enviados los borra el profesional.
12. **Dentro del plan gratuito.** Cada petición tiene 10 ms de cómputo en Cloudflare. Por eso la configuración ya revisada se recuerda, los cupos se calculan sin preguntar la zona horaria de cada uno y la cola atiende 10 tareas a la vez.
13. **El Worker no entra como dueño de la base.** Las tablas viven en el esquema `alendly`, que la API pública de Supabase no ve, y además tienen activada la seguridad por filas. El Worker entra por Hyperdrive con el rol `alendly_worker`, que lee y escribe filas pero no puede cambiar ni borrar tablas. Las copias entran con otro, `alendly_backup`, que solo lee. Alendly no usa las llaves ni la API de Supabase: habla Postgres, y por eso también corre sobre cualquier otro Postgres. Las pruebas usan el 17, el mismo que da Supabase.
