# Haku: aviso automático de actualización (ETAPA 3)

## Memoria de pendientes del panel web

La burbuja automática sigue mostrando las novedades de una sola actualización. El acceso «Pendientes del Libro» en el encabezado de Haku consulta el historial de la copia local, también después de recargar la página. Requiere sesión activa de administrador con acceso a reservas. La cifra suma casos operativos listos y casos que requieren revisión. Una lectura incompleta se indica con «Parcial» o «+». La vista no se abre por sí sola.

Cerrar una notificación deja el cambio disponible. Al volver se comprueba la fuente vigente y se contrasta con Proyecto H. La memoria distingue reserva, servicios y notas. Los abonos y el historial completo se consultan en el informe. Las discrepancias de ocupación no tienen casilla para incorporar. La selección empieza vacía y sólo permite abrir una vista previa. El envío exige la confirmación explícita habitual y una nueva validación de la selección.

### Primera sincronización de dos equipos

En el navegador habitual de cada equipo, abrir Proyecto H con la misma cuenta de administrador, esperar a que el Libro esté actualizado y abrir Haku → Pendientes del Libro. Comprobar «Sincronizado con tu cuenta» y la hora de Chile. Al terminar en el segundo equipo, volver a abrir la lista en el primero. Los dos equipos pueden hacerlo en momentos distintos.

- El primer administrador autorizado de cada perfil recibe el historial local previo. En adelante el historial y los cierres se separan por cuenta. Las copias del Libro son las del navegador.
- La cuenta reúne referencias de los pendientes con fechas de entrada y salida, tipo de cambio, indicadores de campos y huellas. La tabla privada no recibe el archivo, contenido de las celdas, contactos, nombres, servicios en texto, importes ni aprobaciones. La función exige identidad, administrador activo y permiso para ver reservas. No hay acceso directo a la tabla desde la aplicación.
- Si el equipo encuentra una sola ficha coincidente, Haku comprueba el caso con su copia del Libro y el estado actual en Proyecto H. Una referencia por sí sola no permite incorporar. Los cambios mixtos, las bajas y las retiradas que requieren comparación con el texto previo se revisan en el equipo que conserva esa evidencia. Una referencia que no se puede verificar no aumenta el contador.
- La sincronización se intenta al recuperar la copia, abrir la lista, recuperar la conexión o volver a la ventana y tras los guardados. Si no está disponible se conserva el historial local. Cerrar la página interrumpe las consultas. Al regresar se compara el último par disponible cuando hace falta. No se pueden reconstruir ediciones ausentes en ambas copias.
- Quitar el Libro elimina las copias y el historial local de la cuenta actual. Las referencias compartidas quedan sujetas a la ventana del informe. En el siguiente envío se retiran las que llevan más de 30 días desde la salida.

Pruebas sin credenciales ni archivos reales

- `node --test tests/libro-memoria*.test.cjs`
- `node tests/libro-memoria-browser-check.cjs` con Playwright y Chromium
- `psql -v ON_ERROR_STOP=1 -f tests/libro-memoria-cuenta.sql` exclusivamente en una base local de pruebas vacía

## Disparador

El cargador emite `haiku:libro-version-cargada` tras una carga manual válida o una sincronización confirmada desde Google cuyo guardado local terminó y reemplazó bytes distintos con una versión previa disponible. La comparación binaria se realiza en la misma transacción existente: no depende del nombre ni modifica la rotación de actual/anterior. El evento identifica el origen como `manual` o `google` y el resultado del guardado sólo añade metadata de actualización.

Google entrega el archivo mediante `cargarDesdeGoogle()` para conservar el origen de la actualización sin simular una selección manual. El despacho usa la siguiente tarea y verifica de nuevo generación, persistencia y Libro disponible. El listener no bloquea `cargarArchivo()`. Primera carga, archivo idéntico, restauración, lectura inválida, guardado fallido y quitar Libro no disparan el evento. El panel móvil conserva actual y anterior con las mismas reglas. El informe readonly y la WebView independiente de la burbuja móvil siguen exclusivamente en memoria.

## Comparación y aviso

`supabase-asistente-libro-auto-v1.js` escucha el evento dedicado. `haiku:libro-cambio` sólo retira avisos y desactiva acciones anteriores; nunca inicia una comparación.

ETAPA 2 expone `obtenerResultado()` y `mostrarResultado(resultado)`. Manual y automático usan la misma instancia de caché. Si hay una comparación antigua en vuelo, la nueva espera su finalización y después obtiene la generación vigente; no hay paralelismo de comparaciones. El controlador descarta resultados y errores obsoletos y acepta una sola notificación por generación.

La burbuja muestra hasta tres reservas, con nombre/cabaña y hasta tres detalles concretos por reserva; indica cuántos quedan en el informe. El diseño aprobado conserva el ancho de 340 px, separadores y botones, con «Hoy / Mañana / Próximos / Info» en una franja de 24 px, sin círculos ni cifras grandes. Los contadores provienen de `clasificar()`; no alteran la clasificación del informe. Claro y oscuro usan la misma estructura.

Cuando hay una consulta o revisión abierta, el aviso no inserta mensajes ni desplaza la conversación; «Seguir con mi consulta» sólo cierra la burbuja. «Ver informe» se habilita al finalizar la consulta, usa el resultado retenido y abre Haku sólo por acción del usuario. Sin consulta abierta, el mensaje final permanece en el chat. Las acciones de informes anteriores quedan desactivadas al cambiar el Libro.

## Consultas conservadas

`crearLectura()` mantiene una referencia a los bytes actuales, metadatos y copia anterior de esa consulta. Sus workers y cola no se cancelan por una actualización; todas las hojas corresponden a la misma versión. El visor y las consultas siguientes reciben la versión nueva. No añade almacenamiento persistente.

Las consultas del Libro, comparación de versiones, comparación mensual de sólo lectura, servicios y búsqueda BOVE usan esa lectura estable. En servicios sólo se utiliza para consultar; las preparaciones y confirmaciones siguen releyendo la fuente viva. La caché devuelve el informe anterior a quien lo solicitó, pero no lo conserva como vigente ni lo incorpora al historial nuevo.

Actualizar el Libro ya no reemplaza las respuestas por «consulta invalidada». Conserva desplegables, selecciones y datos escritos; añade una nota si la consulta usa una versión anterior. Los controles de generación, permisos y confirmación de reservas/pagos siguen activos: conservar una respuesta no permite guardar desde una comparación antigua. Una recarga de página, cierre de sesión o error real de lectura no quedan cubiertos por esta conservación en memoria.

El detalle distingue fechas (antes → después), notas agregadas/retiradas, cambios de tinaja/horario, servicios agregados/retirados, ocupantes y estados. Los extractos de notas son acotados y ocultan patrones de contacto, documento o monto; los campos de contacto/cobro se describen sin sus valores. El texto del Libro se inserta mediante `textContent`, nunca HTML. Advertencias y ambigüedades se mantienen separadas. Ausencia no se interpreta como cancelación, y una cancelación detectada en el Libro sigue pendiente de confirmación en Proyecto H.

## Verificación

`node --test tests/*.test.cjs`

Los tests de `haiku-libro-auto.test.cjs` instrumentan las dependencias de UI/lectura y simulan IndexedDB en memoria para ejecutar el cargador y su transacción reales. También cargan juntos los módulos de ETAPA 2/3 con eventos y DOM simulados. No usan datos ni escrituras de producción.

Prueba manual pendiente en una ventana privada de la versión local:

1. Cargar XLSX (8): sin aviso.
2. Cargar XLSX (9): aparece Revisando la actualización y después el resumen.
3. Ver informe: tarjeta completa sin nueva comparación.
4. Preguntar «Haku, informe de actualización»: caché inmediata.
5. F5: restauración silenciosa.
6. Volver a cargar (9): sin aviso ni comparación nueva.

No se modificaron matching, huellas, semántica ni selección de hojas. No hay persistencia nueva, cambios operacionales ni escrituras Supabase.
