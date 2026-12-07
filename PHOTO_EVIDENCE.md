# Captura de evidencia fotográfica

Consulta [la guía de integración completa](GUIA_INTEGRACION_FOTOS.md) para autenticación, envío, reintentos y revisión.

El dispositivo inicia sesión como propietario del evento mediante Supabase Auth y envía su **access token** como `Authorization: Bearer <access_token>` a `POST /api/photo-evidence`. Renueva la sesión cuando venza. El evento debe estar en curso y no estar reservado para operación local.

La solicitud debe incluir `Content-Length` y usa `multipart/form-data` con `event_id` (UUID), `device_id` y `capture_id` (cadenas no vacías de hasta 200 caracteres), `captured_at_utc` (fecha ISO 8601 UTC terminada en `Z`, con hasta milisegundos) e `image_file` (JPEG, PNG o WebP sin animación, máximo 20 MiB y 40 millones de píxeles). Ejemplo:

```sh
curl -X POST "$JIKAN_URL/api/photo-evidence" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -F "event_id=$EVENT_ID" -F "device_id=$DEVICE_ID" \
  -F "capture_id=$CAPTURE_ID" -F "captured_at_utc=2026-12-05T14:30:12.123Z" \
  -F "image_file=@llegada.jpg"
```

Reintenta con los mismos identificadores, hora y bytes: una captura existente devuelve `already_received`. Reutilizar el identificador con otros datos devuelve `409`. Un fallo durante la carga puede dejar archivos privados sin registro; el mismo reintento completa la captura. El original se conserva y la copia de visualización se orienta y convierte a JPEG. Las asociaciones RFID apuntan a la lectura aceptada del historial, aunque la marca vigente cambie. Solo el propietario puede revisarla y descargar el original en Administración → Fotografías. La selección pública se limita a corredores actualmente en podio; la imagen se verifica de nuevo al solicitarla.

Aplicar las migraciones `202612050001_photo_evidence.sql` y `202612060001_fix_photo_storage_owner.sql` antes de habilitar el flujo. Las sesiones del dispositivo tienen los permisos del propietario; protege y renueva sus credenciales.

La prueba SQL `tests/photo-evidence.integration.sql` debe ejecutarse dentro de una transacción, después de cargar ambas migraciones y antes de `ROLLBACK`; usa datos de prueba y valida privacidad, idempotencia y auditoría. La prueba del endpoint se ejecuta con `node --test tests/photo-evidence.test.cjs`.
