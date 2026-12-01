# Guías de recepción · referencia visual

[Diseño editable en Figma](https://www.figma.com/design/QaCAPbu2nzVAFYlxQSVumT?node-id=4-5)

Menús en dos columnas, cabecera sin duplicar el nombre, un paso a la vez, datos con divisores y capturas ampliables. Las guías de Manager leen el catálogo privado y cargan la ventana completa al pulsar el recorte. Las guías de reservas usan imágenes locales.

## Capturas incorporadas

Las imágenes locales de la tabla proceden de `PROCESO DE RESERVAS.docx`, entregado por recepción. Las guías de boleta y pago Airbnb usan las capturas de Manager, Cloudbeds y Santander que entregó recepción. Sus recortes y ventanas completas se guardan en el catálogo privado con los datos personales cubiertos.

| Recurso local | Imagen del documento | Tratamiento |
| --- | --- | --- |
| cloudbeds-anadir-pago.png | image13.png | Recorte de Folio y menú Añadir pago |
| santander-movimientos.png | image20.png | Sólo navegación; se excluye la cabecera con el usuario |
| cloudbeds-tarjeta-registro.png | image27.png | Sólo menú Acciones, sin cabecera de la reserva |
| cloudbeds-guardar-pago.png | image14.png | Campos recortados; nombre, habitación, importe y notas ocultos en los píxeles |
| terminal-tarjetas.jpg | image30.jpg | Recorte del terminal, menú Tarjetas |
| terminal-hotel.jpg | image31.jpg | Recorte del terminal, menú Hotel |
| terminal-checkin-checkout.jpg | image29.jpg | Recorte del terminal, menú Check-in / Check-out |
| terminal-monto.jpg | image33.jpg | Recorte del terminal, pantalla de importe sin completar |

Los recortes aplanados se inspeccionaron visualmente y con OCR. No se incluyen originales, datos personales, números de tarjeta ni capas recuperables con esos datos. Las imágenes ilustran controles; sus valores y fechas de ejemplo no se usan como datos para registrar un pago.

## Verificación

Las pruebas recorren las trece guías de Manager y los seis medios de reserva. Verifican el historial, las consultas en curso, el marco del recorte en la captura completa, el foco, Escape y la carga de imágenes en anchos de 320, 390 y 1100 px en ambos temas. Las capturas del navegador se guardan en el artefacto de CI `haku-guias-capturas`.
