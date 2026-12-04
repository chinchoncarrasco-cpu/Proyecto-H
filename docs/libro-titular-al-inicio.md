# Titular de una celda de estadía

El Libro registra un solo titular por celda de estadía: el primer nombre válido después de las notas, etiquetas, roles y datos iniciales. `PROMO HAIKU // Manuel Enríquez` y `PIDE FACTURA // José Manuel` identifican a Manuel y José respectivamente. Los prefijos y todo el contenido posterior se conservan en `texto_original`; la promoción sigue interpretándose por su lector existente.

Una vez identificado el titular, los nombres o frases posteriores no compiten con él. Esto también cubre frases nuevas que aún no estén en el vocabulario de notas. Los nombres extranjeros, compuestos, junto al RUT o junto a FULL DAY mantienen sus reglas de reconocimiento. Un nombre parcial sigue requiriendo formato y evidencia de contacto/ocupación.

La regla se activa en `normalizarHoja` sólo al analizar una celda de estadía. La identificación genérica, comprobantes, cancelaciones y asociaciones entre distintas reservas conservan sus contratos. Dos bloques separados en la misma cabaña y fecha siguen requiriendo revisión.

Las regresiones de titulares, roles, celdas y Full Day reflejan esta regla de operación: sus expectativas anteriores de ambigüedad dentro de una sola celda se sustituyen por la prioridad del titular inicial. La suite conserva pruebas de ambigüedad genérica y de conflictos entre bloques. El recorrido de navegador comprueba los renderizadores de Haku y del informe, con los prefijos y una nota de mascota, en escritorio/móvil y ambos temas.
