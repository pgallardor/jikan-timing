# Guía de integración: evidencia fotográfica

Esta guía describe el contrato disponible en Jikan Timing para un equipo externo que recibe una imagen de una cámara. El disparo y la comunicación con la cámara son responsabilidad de ese equipo; Jikan recibe la imagen, la conserva para revisión y permite asociarla a un corredor.

## 1. Preparación

- Aplica en orden las migraciones `202612050001_photo_evidence.sql` y `202612060001_fix_photo_storage_owner.sql` a la instancia correspondiente. El bucket `photo-evidence` es privado.
- Configura en el dispositivo la URL base de Jikan, el UUID del evento y un `device_id` estable para ese equipo. El evento debe estar **En curso** y no reservado para operación local. La API exige `event_id` en cada solicitud; la asignación por dispositivo no sustituye ese campo.
- El dispositivo necesita una sesión de Supabase del propietario del evento. Esa cuenta conserva todos sus permisos de propietario, no solo los de la cámara: protege las credenciales y los tokens y no los registres en archivos de log.
- Sincroniza el reloj del equipo y conserva la hora real de captura en UTC. El servidor almacena además la hora de recepción.
- La URL `127.0.0.1` solo funciona desde el mismo equipo. Para una cámara en otra máquina, configura una dirección de red accesible y, fuera de una red local de pruebas, utiliza HTTPS.

## 2. Iniciar y renovar sesión

Envía `POST /api/operator/session` con JSON. La primera solicitud recibe `email` y `password` del propietario:

```http
POST /api/operator/session
Content-Type: application/json

{"email":"<email-del-propietario>","password":"<contraseña>"}
```

Una respuesta correcta contiene `access_token`, `refresh_token`, `expires_at` (segundos Unix) y `user`. Usa el access token como `Authorization: Bearer <access_token>` en las capturas. Para renovarlo, envía al mismo endpoint `{"refresh_token":"<refresh-token>"}` y sustituye **ambos** tokens por los devueltos. Si la sesión no es válida o venció, el endpoint responde `401`. No incluyas contraseñas reales en ejemplos, historial de comandos ni logs.

## 3. Enviar una captura

`POST /api/photo-evidence` acepta `multipart/form-data` con estos campos:

| Campo | Tipo y contenido |
| --- | --- |
| `event_id` | UUID del evento. |
| `device_id` | Identificador estable del dispositivo, texto no vacío de hasta 200 caracteres. |
| `capture_id` | Identificador único de la captura para ese evento y dispositivo, texto no vacío de hasta 200 caracteres. |
| `captured_at_utc` | Hora de captura ISO 8601 en UTC, terminada en `Z`, con hasta tres decimales. Ejemplo: `2026-11-28T23:31:00.123Z`. |
| `image_file` | Archivo JPEG, PNG o WebP sin animación; máximo 20 MiB y 40 millones de píxeles. |

La solicitud debe incluir `Content-Length`. `curl` lo calcula automáticamente cuando recibe un archivo local. Ejemplo, con variables configuradas previamente y un token válido:

```sh
curl --fail-with-body -X POST "$JIKAN_URL/api/photo-evidence" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -F "event_id=$EVENT_ID" \
  -F "device_id=$DEVICE_ID" \
  -F "capture_id=$CAPTURE_ID" \
  -F "captured_at_utc=$CAPTURED_AT_UTC" \
  -F "image_file=@/ruta/captura.jpg"
```

Una nueva captura responde `201` con `{"id":"<uuid-foto>","status":"received"}`. El original se guarda tal como se recibió; se genera además una copia JPEG orientada y normalizada de hasta 2000 × 2000 píxeles para visualización. La foto comienza sin asociación ni publicación.

## 4. Cola y reintentos

1. Cuando se capture la imagen, guarda en el equipo el archivo, la hora UTC y un `capture_id` nuevo; conserva esa misma combinación hasta recibir confirmación. Una nueva foto necesita otro identificador.
2. Si se pierde la conexión o la respuesta, reenvía exactamente el mismo archivo, evento, dispositivo, identificador y hora. Una captura ya registrada responde `200` y `status: already_received`, incluso si el evento se cerró después.
3. Si el identificador ya tiene otra imagen u otra hora, la API responde `409`. No sustituyas los bytes bajo el mismo identificador. Un `409` también puede indicar que el evento no está habilitado para recibir capturas; consulta el mensaje y el estado del evento.
4. Ante `401`, renueva o vuelve a iniciar la sesión. `400`, `411`, `413` y `415` indican datos, longitud o imagen inválidos que requieren corrección. `404` indica evento inaccesible o inexistente. `503` indica un fallo al consultar o guardar; conserva la captura y reintenta más tarde.
5. Una interrupción durante la subida puede dejar archivos privados sin registro. Reenviar los mismos datos permite completar la operación; no inventes otro `capture_id` para ese reintento.

## 5. Revisión, llegada y publicación

En administración, abre el evento y selecciona **Fotografías**. Revisa la copia de visualización y, si hace falta, descarga el original. Elige una lectura RFID de llegada aceptada, o deja la lectura vacía e introduce el dorsal exacto. Guarda la revisión; la asociación es de una foto por corredor y un corredor por foto. La lectura RFID queda vinculada a su registro de auditoría. No se realiza reconocimiento automático de dorsales.

Marca **Seleccionar para mostrar en el podio** para autorizar la publicación. La imagen solo es accesible públicamente mientras el corredor tenga un puesto de podio general o de categoría; las fotos sin revisar no se exponen. El original siempre requiere acceso del propietario.

Si corresponde registrar una llegada con la foto, utiliza **Registrar llegada con esta foto** e indica el motivo. Se usa el timestamp de captura, se registra una marca manual y se vincula la foto a la auditoría. Esta operación reemplaza la llegada vigente si existe; la captura debe ser posterior a la salida y el corredor no puede estar marcado DNF.

## 6. Prueba sintética local realizada

En la instancia local se envió una imagen gráfica marcada **PRUEBA SINTÉTICA** a `Carrera Demo Jikan Timing`, dispositivo `camara-demo-sintetica`, asociada por dorsal a Ana Rojas (101). La carrera estaba cerrada: se abrió durante la captura y se restauró a **Cerrado**. El tiempo de llegada original se mantuvo.

Se comprobó la recepción `201`, el reintento `200`, el conflicto `409`, la privacidad antes de revisión, la publicación del JPEG para el podio, el bloqueo del original anónimo y la presencia de la foto en el standing. La llegada manual y su auditoría se comprobaron en una transacción revertida. La demo no tenía lecturas RFID de llegada, por lo que esa asociación no se probó allí. La autenticación de la prueba usó una sesión sintética del propietario emitida para la instancia local; no sustituye una prueba de inicio y renovación de sesión ni una prueba con cámara física.

- Revisión: `http://127.0.0.1:3000/admin/events/13586976-d2bd-4b54-a13e-7cb03a9b650a/photos`
- Standing: `http://127.0.0.1:3000/e/carrera-demo-jikan-timing-4da886`

La captura permanece en la demo y está seleccionada para publicación para que pueda inspeccionarse. Su imagen es ilustrativa y lleva un aviso visible de prueba; no representa una llegada real.
