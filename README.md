# Alendly

Agenda de citas de código abierto para profesionales que atienden por videollamada. Una persona elige hora y deja sus datos sin crear una cuenta; el profesional recibe la cita en su Google Calendar, con enlace de Meet.

Corre en un Worker de Cloudflare con una base de datos de Supabase. Para un consultorio alcanza el plan gratuito de los dos, y pasar al Pro de Supabase no cambia nada del código.

```sh
npm install https://github.com/deicide696/alendly/releases/download/v0.1.0-rc.1/alendly-0.1.0-rc.1.tgz
npx alendly init     # los archivos de una agenda de ejemplo
npx alendly dev      # abierta en tu computador, sin ninguna cuenta
npx alendly deploy   # publicada en tu dirección
```

Se instala en un proyecto tuyo, que guarda solo tu marca, tus textos y tu dirección. Empieza por la [instalación](docs/instalacion.md).

## Qué hace

- **Reserva en dos pasos**, pensada para el celular: la hora, que está a la vista desde que abre, y los datos.
- **Nunca dos citas a la vez.** Lo garantiza la base de datos, no solo la página.
- **Lee tu Google Calendar** al momento: lo que ya tienes no se ofrece.
- **Con Google desde la primera pantalla.** Quien entra con su cuenta no escribe el nombre ni el correo. Y si lo prefieres, [solo con Google](docs/configuracion.md#solo-con-google).
- **Quien vuelve solo confirma sus datos**: entra con Google, con un código a su correo o desde un dispositivo que ya la conoce.
- **Mover y cancelar** con el enlace del correo, sin cuentas ni contraseñas.
- **Los clientes de antes no empiezan de nuevo.** Los anotas en el panel y cada uno recibe un enlace personal, que usa una sola vez. Después les basta entrar, y encuentran primero su día y hora de siempre. También hay un enlace privado, igual para todos.
- **Panel** al que se entra solo con Google, con citas, horario, días cerrados, tipos de cita y enlaces.

## Privacidad

Está hecha para consultas donde saber quién va ya es delicado.

- Nombre, correo, celular y enlace de la videollamada se guardan cifrados, con una llave que no está en la base de datos.
- La página responde igual si un correo o un celular ya tiene citas o no: nadie puede averiguar quién es cliente.
- Correos y eventos dicen «Cita con…» y nada más. No nombran la profesión ni el tipo de cita.
- Cada autorización guarda la versión del texto, la fecha y quién la dio. Los datos se borran solos después de 12 meses sin citas, o de los que decidas.
- No pregunta el motivo de la consulta y no tiene rastreadores.

## Usarla

- [Instalación](docs/instalacion.md): de la carpeta vacía a la agenda publicada en tus cuentas.
- [Configuración](docs/configuracion.md): marca, textos, tipos de cita y privacidad.
- [Arquitectura](docs/arquitectura.md): módulos, tablas, rutas y decisiones.

## Cambiar su código

Necesitas Node 22.19 o más nuevo y pnpm 10. No hace falta ninguna cuenta ni instalar una base de datos: Google y el correo son simulados, y el Postgres local viene con el proyecto.

```sh
pnpm install
pnpm dev
```

| Dirección                   | Qué es                                                                         |
| --------------------------- | ------------------------------------------------------------------------------ |
| http://localhost:8787       | La página de reserva de una profesional ficticia                               |
| http://localhost:8787/panel | Su panel. Entra con Google como Laura Ejemplo y conecta el calendario simulado |
| http://localhost:8788       | Los correos que «salieron», con los códigos y los enlaces                      |

`pnpm dev --fresh` empieza con la base vacía. `pnpm dev otra/alendly.json` usa otra configuración.

```sh
pnpm test                        # motor, API y privacidad, contra un Postgres local
pnpm test:e2e                    # los recorridos completos en un navegador
pnpm build && pnpm test:package  # el paquete, instalado y publicado desde otro proyecto
```

Para sacar una versión, cambia el número en `package.json` y en las direcciones de `README.md` y `docs/instalacion.md`, escribe qué trae en `CHANGELOG.md` y pon en `main` una etiqueta con ese número, como `v0.1.0`. GitHub prueba el paquete y lo publica.

## Licencia

[MIT](LICENSE).
