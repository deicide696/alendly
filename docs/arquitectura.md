# Arquitectura de Alendly

Un solo Worker de Cloudflare atiende la página de reserva, el panel del profesional y la API. Los datos viven en Postgres, en un proyecto de Supabase. El mismo código sirve para el plan gratuito y para el Pro.

## Módulos

| Carpeta                     | Qué hace                                                                                                                                              |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared`                | Lo que usan el navegador y el Worker: el formato de la configuración (`config.ts`), el cálculo de cupos (`slots.ts`) y los tipos de la API (`api.ts`) |
| `src/worker/routes`         | Rutas públicas, de mis citas, de la entrada (`access.ts`), del panel y de la conexión con Google Calendar                                             |
| `src/worker/page.ts`        | La página, que sale del Worker con la marca, los tipos de cita y quién vuelve ya escritos en ella                                                     |
| `src/worker/answers.ts`     | Lo que un cliente alcanza a ver de un tipo de cita, de su cita y de sí mismo                                                                          |
| `src/worker/visitor.ts`     | La sesión de quien reserva, en una cookie, y cuándo se acaba                                                                                          |
| `src/worker/clients.ts`     | La lista de quienes ya venían y la invitación de cada uno                                                                                             |
| `src/worker/db`             | Todas las consultas a la base. Reservar, mover y cancelar son una sola transacción cada una                                                           |
| `src/worker/google`         | Conexión OAuth, horas ocupadas y eventos con Meet, sin librerías de Google                                                                            |
| `src/worker/mail`           | Textos de los correos y envío por Resend                                                                                                              |
| `src/worker/jobs.ts`        | La cola: lo que falta por hacer en Google y en el correo, con reintentos                                                                              |
| `src/worker/host-notice.ts` | Lo que el profesional necesita saber de cada cita: quién viene, si ya ha venido y qué más tiene ese día                                               |
| `src/worker/crypto.ts`      | Cifrado, huellas de correo, códigos y enlaces firmados                                                                                                |
| `src/web`                   | Página de reserva, mis citas y panel, en Preact                                                                                                       |
| `src/dev`                   | Google y Resend simulados, y un Postgres local, para trabajar y probar sin cuentas                                                                    |
| `scripts`                   | `dev.ts`, `migrate.ts`, `apply-config.ts`, `backup.ts` y `new-secrets.ts`                                                                             |
| `tests`, `e2e`              | Pruebas contra un Postgres de verdad, y recorridos en un navegador                                                                                    |
| `config/ejemplo`            | Un profesional ficticio                                                                                                                               |
| `migrations`                | El esquema de la base                                                                                                                                 |

## Tablas

| Tabla                              | Qué guarda                                                                                                                                                                                                                                         |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `projects`                         | Un proyecto por cliente: dirección, marca, textos y límites de citas                                                                                                                                                                               |
| `project_files`                    | Logo y tipografías                                                                                                                                                                                                                                 |
| `hosts`                            | El profesional: nombre, correo, zona horaria y las cuentas de Google que abren su panel                                                                                                                                                            |
| `google_connections`               | La sesión de Google, cifrada, y los calendarios que bloquean cupos                                                                                                                                                                                 |
| `schedule_rules`, `date_overrides` | Horario semanal y fechas con horario propio                                                                                                                                                                                                        |
| `event_types`, `event_type_hosts`  | Tipos de cita, sus reglas y quién los atiende                                                                                                                                                                                                      |
| `contacts`                         | Nombre, correo y celular, cifrados. Se buscan por una huella del correo o del celular. Con `googleOnly`, a veces también la de su cuenta de Google. Dicen a qué páginas ya venía la persona, según el profesional, y si alguien ya entró como ella |
| `bookings`                         | La cita. Fecha y estado en claro; lo demás, cifrado                                                                                                                                                                                                |
| `consent_texts`, `consents`        | Cada versión del texto de autorización, y quién autorizó cuál                                                                                                                                                                                      |
| `access_codes`                     | Códigos de un solo uso, sin guardar el código                                                                                                                                                                                                      |
| `jobs`                             | Tareas pendientes, solo con identificadores                                                                                                                                                                                                        |
| `rate_limits`                      | Intentos por dirección o por correo, bajo una huella                                                                                                                                                                                               |

## Rutas

| Ruta                                               | Para qué                                                                                |
| -------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `POST /api/event-types`                            | Los tipos de cita que abre el enlace privado                                            |
| `POST /api/slots`                                  | Los cupos de un mes y del siguiente, agrupados por el día del cliente                   |
| `POST /api/bookings`                               | Reservar                                                                                |
| `POST /api/google/sign-in`, `/finish`              | Entrar con Google, quien reserva o el profesional                                       |
| `POST /api/access/code`, `POST /api/access/verify` | Pedir un código con el correo o el celular, y cambiarlo por una sesión                  |
| `POST /api/me/remember`, `/forget`                 | Recordar a la persona en este dispositivo, u olvidarla en este o en todos               |
| `POST /api/me/invitation`                          | Atar a la cuenta que entró el contacto que anotó el profesional                         |
| `POST /api/manage`, `/move`, `/cancel`             | Ver, mover o cancelar una cita con el enlace del correo                                 |
| `/api/panel/*`                                     | Citas, clientes, horario, tipos de cita, enlace privado, calendarios y borrado de datos |
| `/api/google/start`, `/api/google/callback`        | Conectar Google Calendar                                                                |

Leer tipos de cita y cupos es `POST` porque la petición puede llevar el código de un enlace, y en la dirección quedaría escrito en los registros.

Entrar con Google o con un código responde quién es la persona, con su correo y su celular tapados, sus citas y lo que puede reservar. A quien vuelve con la sesión abierta, eso le llega escrito en la página.

Páginas: `/` (nuevos, y quienes ya vinieron), `/<page>` (lo mismo, para otro servicio), `/privado#…` (clientes que Alendly todavía no conoce), `/invitacion#…` (el enlace personal de quien ya venía), `/citas`, `/cita#…`, `/panel` y `/entrar`, donde Google devuelve a la persona. Lo que va después de `#` no llega al servidor ni a sus registros.

## Decisiones

1. **Sin choques, en la base de datos.** Una restricción de exclusión de Postgres impide que un profesional tenga dos citas cruzadas, haga lo que haga el código. No depende de lo que se haya leído antes: si dos reservas llegan en el mismo instante, la segunda no entra.
2. **Reservar es una sola transacción.** Las reservas de un proyecto se escriben una por una, con un candado que dura lo que dura la transacción. Un `INSERT … SELECT` escoge a la persona en turno, comprueba el cupo y respeta el límite de citas. La autorización y las tareas pendientes entran con ella.
3. **La misma respuesta para todos.** Quien reserva desde la entrada pública lee siempre «Revisa tu correo». Si ese correo ya llegó a su límite de citas, no se crea otra: el cupo queda apartado dos horas, para que la página se comporte igual, y al buzón llega un aviso con la cita que ya tiene.
4. **Los datos escritos sin comprobar no cambian un contacto.** Quedan solo en esa cita. Un contacto se actualiza únicamente después de confirmar el correo, con Google o con un código.
5. **Un solo secreto.** `ALENDLY_SECRET` da una llave distinta para cada uso (HKDF). Cada texto cifrado queda atado a su fila.
6. **El calendario se concilia, no se ordena.** Una tarea compara la cita con el evento de Google y lo crea, lo mueve o lo borra. Repetirla no duplica nada, porque el evento lleva el identificador de la cita. Si el profesional mueve o borra el evento en Google, Alendly lo nota al ir a enviar el recordatorio.
7. **Textos discretos.** Lo que recibe quien reserva, en el correo o en el calendario, dice «Cita con» y el nombre discreto de la marca, sin el tipo de cita. El aviso al profesional sí dice quién viene, para qué y cómo queda ese día, pero no en el asunto ni en la vista previa, que se ven con el celular bloqueado. De las demás citas de ese día solo dice el tipo.
8. **Si Google no responde, no hay cupos.** Mostrar horarios sin saber qué está ocupado sería peor. Si la conexión se corta, el profesional recibe un correo y la página ofrece los otros medios de contacto.
9. **La configuración manda sobre la marca; el panel, sobre las reglas.** El archivo de cada cliente actualiza marca, textos y privacidad cada vez que se aplica. Horario y reglas se cargan solo la primera vez.
10. **Los robots pagan antes de entrar.** Reservar y pedir un código pasan por Turnstile y por límites de intentos. El límite de códigos es por conexión y correo, para que nadie pueda dejar sin entrar al dueño de un buzón.
11. **Borrar es parte del diseño.** Una limpieza cada hora borra los datos de contacto cuando pasan los meses de `retentionMonths` desde la última cita. Quedan la fecha y la autorización, sin persona. El panel lo hace antes si alguien lo pide. Alendly no borra lo que ya salió de ella: los eventos del calendario y los correos enviados los borra el profesional.
12. **Dentro del plan gratuito.** Cada petición tiene 10 ms de cómputo en Cloudflare. Por eso la configuración ya revisada se recuerda, los cupos se calculan sin preguntar la zona horaria de cada uno y la cola atiende 10 tareas a la vez.
13. **El Worker no entra como dueño de la base.** Las tablas viven en el esquema `alendly`, que la API pública de Supabase no ve, y además tienen activada la seguridad por filas. El Worker entra por Hyperdrive con el rol `alendly_worker`, que lee y escribe filas pero no puede cambiar ni borrar tablas. Las copias entran con otro, `alendly_backup`, que solo lee. Alendly no usa las llaves ni la API de Supabase: habla Postgres, y por eso también corre sobre cualquier otro Postgres. Las pruebas usan el 17, el mismo que da Supabase.
14. **Escribir un correo o un celular no muestra nada de nadie.** Alendly reconoce a una persona solo si demuestra que el buzón es suyo, de una de estas maneras:
    - Con Google, cuando [Google garantiza el correo](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token): los de Gmail y los de Google Workspace. Con cualquier otro, Google solo ahorra escribir el nombre y el correo, salvo en el modo de la decisión 21.
    - Con un código. Si escribe su celular, el código llega al correo con el que reservó. Si nadie reservó con ese celular, no sale nada y la respuesta es la misma.
    - Con un dispositivo que la recuerda.

    Aun así, la página muestra el correo y el celular tapados. El enlace de un correo solo abre su cita: se puede reenviar, así que no deja entrar ni recordar.

15. **Recordar es una decisión de la persona.** La sesión dura una hora. Con la cita ya confirmada, la página pregunta si la recuerda en ese dispositivo: son 90 días, que se renuevan con cada visita. La sesión va en una cookie cifrada que ningún código de la página puede leer. Olvidar un dispositivo borra la suya; salir de todos, o borrar los datos de la persona, deja sin valor las demás.
16. **Al panel solo se entra con Google.** No hay contraseña ni código que robar, y la verificación en dos pasos es la que tenga la cuenta. Las cuentas habilitadas están en el archivo de configuración, no en el panel, y se revisan en cada petición. La sesión dura doce horas.
17. **Nada de Google corre en la página.** El botón lleva a Google y Google devuelve a `/entrar`: no hay scripts de terceros. Alendly pide solo el nombre y el correo, no guarda ninguna llave de quien reserva y no recibe ningún permiso sobre su cuenta. A quien reserva, Google le pide escoger la cuenta solo cuando hace falta: la primera vez, si tiene varias abiertas o si acaba de salir. En el panel la pide siempre. Dentro de Instagram o Facebook, donde Google no deja entrar, el botón no aparece.
18. **Pocos viajes, y ninguno sin límite.** Desde un celular con mala señal se nota cada viaje al servidor. Por eso la página llega con todo lo que necesita para mostrarse, cada consulta de cupos trae dos meses y volver de Google no la carga otra vez. Ninguna respuesta se espera más de 15 segundos, o 30 si cambia algo: después la página lo dice y deja intentar de nuevo, y lo que solo es leer lo intenta sola cuando vuelve la conexión. Volver a enviar la misma reserva no crea otra, porque lleva el mismo identificador.
19. **El enlace privado se necesita una sola vez.** Quien entra con Google o con un código y ya tuvo una cita recibe en la página pública lo que abre el enlace: los tipos de cita de clientes y su límite de citas próximas. «Ya tuvo una cita» es que una confirmada haya terminado, o que haya reservado con el enlace privado vigente. Si el profesional cambia el enlace, quien solo reservó con el anterior y nunca vino deja de verlos. Una cita de la página pública que se canceló no cuenta, y escribir el correo de otra persona tampoco.
20. **El horario de siempre no espera al calendario.** Si en las últimas seis citas de alguien se repiten tipo, día de la semana y hora, la página llega con las próximas fechas de ese horario y las cruza con los cupos que de todos modos pide al abrir. Así no hay otra consulta a Google, y solo se ofrecen las que están libres.
21. **Solo con Google es una opción, no otro código.** Con `googleOnly`, el servidor cierra lo demás: no manda ni recibe códigos, no acepta una reserva sin sesión de Google ni con un correo escrito, y deja de reconocer las sesiones que empezaron con un código. Cerrarlo solo en la página no serviría, porque cualquiera puede llamar a la API. En este modo entran también las cuentas de Google con un correo que Google no administra, como uno de Hotmail. De esas, Google no dice de quién es hoy el buzón, así que el contacto queda atado a la cuenta con la que empezó, por una huella de su identificador: otra cuenta con ese mismo correo no entra. Por lo mismo tampoco abre un contacto que alguien creó escribiendo ese correo. Si el correo lo anotó el profesional, el contacto es de la primera cuenta que entra con él. Si Google falla, quitar la opción devuelve el formulario y el código.
22. **Cada servicio, en su página.** Un tipo de cita puede llevar `page`, y entonces se ofrece en esa dirección y no en la principal. Ser cliente, el límite de citas próximas, el horario de siempre y el enlace privado son de cada página: quien vino solo no ve las citas de equipo, y quien vino con su equipo puede empezar solo. El enlace privado dice de qué página es, y su firma no deja cambiarla. En los correos esa dirección no sale: el botón para reservar de nuevo abre la cita cancelada, y desde ahí se llega.
23. **Lo del menor se pregunta una vez.** El nombre queda cifrado en el contacto del representante, y las citas siguientes son para esa misma persona sin volver a pedir la autorización, mientras su texto no cambie. Solo sirve la que se dio como representante: la que un adulto dio para sí no cubre a un menor. Quien canceló antes de venir vuelve a responder. Las citas con acompañante no lo heredan, porque a esas viene el adulto.
24. **Quien ya venía no empieza de nuevo.** El profesional anota en el panel a quienes ya atiende, con su nombre y su celular o su correo, y a cada uno le envía un enlace personal. Quien lo abre y entra queda atado a ese contacto, con su cuenta, y desde ese momento es un cliente. Sin el enlace también queda reconocido si su correo es el que anotó el profesional.
    - El enlace sirve una sola vez. Antes de entrar no muestra nada, y después solo lo abre la misma cuenta.
    - Si esa cuenta ya tenía datos de alguien, la página pregunta antes de unirlos, porque el enlace se pudo abrir en el dispositivo de otra persona. Un menor y un adulto que viene para sí no se unen nunca.
    - Si alguien reserva como nuevo con el celular de una persona de la lista, la página no se lo dice: cualquiera podría escribir un celular para saber si es de un cliente. Lo ve el profesional en el panel, y decide si son la misma persona.
    - Nadie autoriza por otro. La autorización de datos se pide en la primera reserva, y si es para un menor, la persona dice además que es su representante.
25. **Del calendario se lee lo justo.** Para ofrecer cupos, Alendly pregunta qué horas están ocupadas y nada más. Los títulos los lee solo para el aviso al profesional, del día de esa cita, y no los guarda.
    - No pide la descripción de ningún evento ni quién más va. De lo que el profesional marcó como privado, y de un calendario que no es suyo, el aviso dice solo la hora.
    - Si Google no responde, el aviso sale sin esa parte. Un día a medias parecería un día libre.
    - Lo que sale en un correo ya no lo borra Alendly: queda en el buzón del profesional y en Resend, y la política de privacidad del cliente debe decirlo.
