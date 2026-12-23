/* Libro: pure, read-only interpretation. Every inference retains its source. */
(function (root) {
    "use strict";
    const normalizar = v => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
    // Sólo formato; la validación del RUT permanece en los guards existentes.
    function normalizarDocumento(valor, tipo) {
        if (valor == null || (tipo && tipo !== 'rut')) return valor;
        if (!/^\s*(?:\d{7,8}|\d{1,2}\.\d{3}\.\d{3})\s*-?\s*[\dkK]\s*$/.test(String(valor))) return valor;
        const compacto = String(valor).replace(/[.\s-]/g, '').toLowerCase();
        return compacto.slice(0, -1) + '-' + compacto.slice(-1);
    }
    const documentoCanon = (valor, tipo) => String(normalizarDocumento(valor, tipo) ?? '');
    const meses = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
    const digitos = v => String(v || "").replace(/\D/g, "");
    function promocionReserva(texto) {
        if (!/^promo\s+(?:haiku|haku)\b/.test(normalizar(texto))) return null;
        return Object.freeze({ version:1,codigo:'PROMO_HAKU',descuento_porcentaje:10,
            horas_tinaja_cortesia:1,codigos_tinaja:Object.freeze(['tinajaJacuzzi','tinajaTonel']) });
    }
    // En el Libro el slash es un separador de campos, salvo cuando pertenece a
    // un token léxico conocido. El Libro contiene fechas completas/parciales y
    // las abreviaturas C/U y C/D; proteger el token completo evita mutilar el
    // contenido sin convertir cada frase del Libro en una excepción.
    const fechaBarraRepetida = /\b(\d{1,2})\/\/(0?[1-9]|1[0-2])\/(\d{4}|\d{2})\b/g;
    function leerFechasConBarraRepetida(texto, transformar) {
        return String(texto ?? '').replace(fechaBarraRepetida, (original, dia, mes, anio) =>
            iso(Number(anio) + (anio.length === 2 ? 2000 : 0), Number(mes), Number(dia))
                ? transformar(original, dia, mes, anio) : original);
    }
    function separarCampos(texto) {
        const tokens = [];
        const proteger = valor => {
            tokens.push(valor);
            return `\uE000${tokens.length - 1}\uE001`;
        };
        const protegido = leerFechasConBarraRepetida(texto, proteger)
            .replace(/\b\d{1,2}\s*\/\s*\d{1,2}\s*\/\s*(?:\d{4}|\d{2})\b|\b\d{1,2}\/\d{1,2}\b(?!\/\d)|\bC\s*\/\s*[UD]\b/gi, proteger);
        return protegido.split(/\s*(?:\/+\*\/+|\/+)\s*|\r?\n/).map(x => x.trim())
            .filter(Boolean).map(x => x.replace(/\uE000(\d+)\uE001/g, (_, indice) => tokens[Number(indice)]));
    }
    // PAX/personas/huéspedes expresan un total, no una categoría de edad.
    // Un campo se acepta completo para no confundir tarifas, capacidades,
    // horas ni cantidades de servicios con la ocupación del alojamiento.
    const unidadOcupacion = /^(\d+)\s*(?:(adlt?|adult[oa]?s?|aldt)|(nin[oa]s?|kids?|chld|menor(?:es)?|nna)|(pax|personas?|huesped(?:es)?)|mascotas?|pets?|noches?)(?=\b|\d)/;
    function leerCampoOcupacion(campo) {
        let resto = campo.replace(/^(?:cantidad de )?(?:pax|personas?|huesped(?:es)?)\s*:\s*(\d+)$/, '$1 pax')
            .replace(/^(?:ocupacion|total)\s*:\s*/, '')
            .replace(/\s*\(([^()]*)\)$/, ' $1')
            .replace(/\s+de \d{1,2} (?:anos?|meses?)$/, '')
            .replace(/\.$/, '');
        resto = resto.replace(/^(?:adl|adultos?) por confirmar\s*\+\s*/, '')
            .replace(/^incluye[n]?\s+(?=\d+\s*(?:nin[oa]s?|kids?|chld|menor(?:es)?|nna)\b)/, '');
        const datos = {};
        while (resto) {
            const m = resto.match(unidadOcupacion);
            if (!m) return null;
            const clave = m[2] ? 'adultos' : m[3] ? 'ninos' : m[4] ? 'total' : null;
            const n = Number(m[1]);
            if (clave) {
                if (n > 32767 || (n === 0 && clave !== 'ninos')) return null;
                if (clave in datos) return { contradictoria: true };
                datos[clave] = n;
            }
            resto = resto.slice(m[0].length).trim();
            if (!resto) break;
            resto = resto.replace(/^(?:\+|,|y\b|incluye[n]?\b|incluid[oa]s?\b)\s*/, '');
            if (!resto) return null;
        }
        if (datos.total && datos.ninos && !datos.adultos && /\+/.test(campo)) {
            // «2 personas + 1 niño» podría significar dos o tres en total.
            return { ninos:datos.ninos };
        }
        return datos;
    }
    function leerOcupacion(texto) {
        const datos = { adultos:null, ninos:null, total:null, grupo:null };
        const conflictos = new Set();
        const registrar = (clave, n) => {
            if (n > 32767 || (n === 0 && clave !== 'ninos') || (datos[clave] !== null && datos[clave] !== n)) {
                conflictos.add(clave);
            } else datos[clave] = n;
        };
        let contextoServicio = false;
        for (const campo of separarCampos(texto).map(normalizar)) {
            if (/\b(?:tinajas?|jacuzzi|tonel|masajes?|desayunos?|cenas?)\b/.test(campo)) contextoServicio = true;
            else if (/^(?:\d+\s*noches?\b|full\s*day\b|rut\b|tel(?:efono)?\s*:|correo\s*:|ocupacion\s*:)/.test(campo) || /@/.test(campo)) contextoServicio = false;
            if (contextoServicio || !/\d/.test(campo)) continue;
            // El reparto local tiene prioridad sobre el total repetido del grupo.
            const reparto = campo.match(/^(?:grupo de )?(\d+)\s*(?:pax|personas?|huespedes?)\s*\(\s*(\d+)\s*(?:pax|personas?|huespedes?)?\s*(?:aca|aqui|en esta cabana)\s*\)$/);
            if (reparto) {
                registrar('grupo', Number(reparto[1]));
                registrar('total', Number(reparto[2]));
                continue;
            }
            const grupo = campo.match(/^grupo(?: de|:)?\s*(\d+)\s*(?:pax|personas?|huespedes?)$/)
                || campo.match(/^(?:grupo de )?(\d+)\s*(?:pax|personas?|huespedes?) en \d+ cabanas$/);
            if (grupo) {
                registrar('grupo', Number(grupo[1]));
                continue;
            }
            const declaracion = leerCampoOcupacion(campo);
            if (!declaracion) continue;
            if (declaracion.contradictoria) conflictos.add('repetida');
            else for (const [clave, n] of Object.entries(declaracion)) registrar(clave, n);
        }
        for (const clave of conflictos) if (clave in datos) datos[clave] = null;
        const { adultos, ninos, total, grupo } = datos;
        const suma = adultos === null ? null : adultos + (ninos ?? 0);
        const local = total ?? suma;
        const contradictoria = conflictos.size > 0 || (local !== null && (local > 32767 ||
            (suma !== null && local !== suma) || (ninos ?? 0) > local || (grupo !== null && local > grupo)));
        return { adultos, ninos, huespedes_total: conflictos.has('total') || local > 32767 ? null : local,
            huespedes_grupo:grupo, ocupacion_contradictoria:contradictoria };
    }
    // Las cantidades de preparación se leen aparte de la ocupación. Exigir
    // el campo completo evita interpretar preguntas, negaciones y cobros.
    function analizarPreparacion(partes) {
        const perros = new Set(), camas = new Set();
        let completa = true;
        for (const parte of partes.flatMap(x => /[\/\n]/.test(x) ? separarCampos(x) : [x])) {
            if (!parte.trim()) continue;
            if (!/perr|cama/i.test(parte)) { completa = false; continue; }
            const campo = normalizar(parte).replace(/\.$/, '').replace(/([a-z])(?=\d)/g, '$1 ');
            const unidades = campo.split(/\s*[,;+]\s*|\s+y\s+|\s+(?=\d)/)
                .map(x => x.match(/^([1-9]\d?)\s*(perr[oa]s?|cama\s*adicional|camas\s*adicionales)$/));
            if (!unidades.every(Boolean)) { completa = false; continue; }
            for (const [, cantidad, unidad] of unidades) {
                const destino = unidad.startsWith('perr') ? perros : camas;
                destino.add(Number(cantidad));
            }
        }
        return {perros, camas, completa:completa && perros.size + camas.size > 0 && perros.size <= 1 && camas.size <= 1};
    }
    function soloPreparacionAlojamiento(notas) {
        return Array.isArray(notas) && notas.every(n => typeof n === 'string') && analizarPreparacion(notas).completa;
    }
    // Separar o juntar los fragmentos rojos no equivale a retirar un pedido.
    // No basta con que la nota actual sea válida: cada indicación anterior
    // debe seguir presente con su cantidad, sin preguntas ni texto libre.
    function conservaPreparacion(antes, ahora) {
        if (!soloPreparacionAlojamiento(antes) || !soloPreparacionAlojamiento(ahora)) return false;
        const anterior = preparacionAlojamiento(antes), actual = preparacionAlojamiento(ahora);
        return ['mascotas','camas_adicionales'].every(k => anterior[k] == null || anterior[k] === actual[k]);
    }
    function preparacionAlojamiento(partes, mascotas = null) {
        const {perros, camas} = analizarPreparacion(partes);
        // No sumar repeticiones ni suplir una cantidad explícita de mascotas.
        // El origen permite reconocer las fichas que antes se leían sin mascota.
        return {
            ...(mascotas === null && perros.size === 1 ? {mascotas:[...perros][0], mascotas_por_perro:true} : {mascotas}),
            ...(camas.size === 1 ? {camas_adicionales:[...camas][0]} : {})
        };
    }
    function documentoDelLibro(texto) {
        for (const fragmento of separarCampos(texto)) {
            // Sin guion, los números también pueden ser teléfonos o folios.
            // Exigir una etiqueta RUT y el fragmento completo evita inferir identidad.
            const compacto = fragmento.match(/^rut(?:\s*:\s*|\s+)(\d{8,9})$/i);
            const existente = fragmento.match(/\b\d{1,2}\.?\d{3}\.?\d{3}(?:-[\dkK]|[kK])\b|\b[A-Z]{2,3}\d{5,}\b/);
            if (compacto || existente) return normalizarDocumento((compacto || existente)[compacto ? 1 : 0]);
        }
        return null;
    }
    function evidenciaTransferencia(pago) {
        if (!pago || typeof pago !== 'object') return null;
        const camposOperacion = separarCampos(pago.texto_original).filter(f => /^(?:n(?:ro|umero|úmero)?\.?\s*(?:de\s*)?)?operaci[oó]n\b/i.test(f));
        const operaciones = camposOperacion.map(f => f.match(/^(?:n(?:ro|umero|úmero)?\.?\s*(?:de\s*)?)?operaci[oó]n\s*(?:bancaria\s*)?[:#.]?\s*([a-z0-9-]{1,64})$/i)?.[1]?.toUpperCase())
            .filter(op => op && /\d/.test(op));
        const glosas = separarCampos(pago.detalle_bancario || pago.texto_original).flatMap(fragmento => {
            const m = fragmento.match(/^(?:(transf(?:erencia)?\.?)\s+)?(\d{7,12}[kK]?)(?:\s+(transf(?:erencia)?\.?))?(?:\s+([\p{L}][\p{L}\s.'’-]+))?$/iu);
            if (!m || (!m[1] && !m[3] && pago.medio_pago !== 'transferencia')) return [];
            // El banco puede mostrar sólo el número. No completar el nombre
            // con el titular: un tercero también puede realizar el abono.
            const nombre = m[4]?.trim() || null, palabras = nombre?.split(/\s+/) || [];
            // El banco también entrega nombres truncados, por ejemplo COMER.
            // Se conserva exactamente ese texto, sin inventar el nombre completo.
            if (nombre && (palabras.length > 8 || /\b(?:cab|noches?|saldo|folio|codaut|telefono|factura|bove|manager|manageer|pendiente|pend|pendt|confirmar)\b/.test(normalizar(nombre)))) return [];
            return [{glosa_original:fragmento,numero_remitente:m[2],nombre_remitente:nombre}];
        });
        if (!glosas.length && pago.medio_pago !== 'transferencia') return null;
        const glosa = glosas[0] || null, motivos = [];
        if (!glosa) motivos.push('Falta una glosa bancaria reconocible con el número del remitente.');
        if (glosas.length > 1) motivos.push('La fila contiene más de una glosa bancaria; requiere revisión.');
        if (new Set(operaciones).size > 1) motivos.push('La fila contiene números de operación bancaria contradictorios.');
        if (operaciones.length !== camposOperacion.length) motivos.push('El número de operación bancaria está incompleto o no es inequívoco.');
        if (pago.medio_pago !== 'transferencia' || /\b(?:web\s*pay|debito|credito|efectivo)\b/.test(normalizar(pago.texto_original)))
            motivos.push('El medio de la fila no confirma exclusivamente una transferencia.');
        if (pago.codigo_autorizacion || pago.folio || pago.bovtar)
            motivos.push('La transferencia contiene identificadores de tarjeta; revisa la contradicción de medio.');
        const fila = pago.evidencia_financiera?.columnas_ocupadas;
        if (pago.evidencia_financiera?.sector !== 'pagos' || !['fecha','detalle','concepto','monto'].every(k => fila?.[k]))
            motivos.push('Falta evidencia propia de la fila bancaria: fecha, detalle, concepto o monto.');
        if (!pago.origen?.hoja || !pago.origen?.celda) motivos.push('Falta el origen verificable de la fila del Libro.');
        const fecha = String(pago.fecha_comprobante || ''), partes = fecha.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!partes || iso(partes[1],partes[2],partes[3]) !== fecha) motivos.push('Falta una fecha válida de recepción de la transferencia.');
        if (!Number.isSafeInteger(Number(pago.monto)) || Number(pago.monto) <= 0) motivos.push('Falta un monto válido de la transferencia.');
        if (String(pago.moneda || '').toUpperCase() !== 'CLP') motivos.push('Falta una moneda CLP compatible para la transferencia.');
        if (pago.pago_recibido !== true || pago.estado_pago !== 'registrado_en_libro' ||
            /\b(?:por|x)\s+(?:pagar|confirmar)\b|saldo\s+pendiente|reembols|anulad|rechazad|cancelad/.test(normalizar(pago.texto_original)))
            motivos.push('La fila no confirma una transferencia recibida.');
        if (pago.advertencias?.length) motivos.push(...pago.advertencias);
        if (pago.clasificacion_financiera && pago.clasificacion_financiera !== 'pago_real')
            motivos.push('La fila bancaria está marcada como incompleta o dudosa en el Libro.');
        return {...glosa,version:2,operacion_bancaria:new Set(operaciones).size === 1 && operaciones.length === camposOperacion.length ? operaciones[0] : null,
            valida:motivos.length === 0,motivos,fecha_recepcion:pago.fecha_comprobante || null,
            pagador:glosa ? {nombre:glosa.nombre_remitente,numero_remitente:glosa.numero_remitente,fuente:'glosa_bancaria'} : null};
    }
    function iso(y, m, d) {
        const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
        return date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d) ? date.toISOString().slice(0, 10) : null;
    }
    const sumarDias = (fecha, dias) => new Date(Date.parse(fecha + "T12:00:00Z") + dias * 86400000).toISOString().slice(0, 10);
    function fechaTexto(v) {
        const m = String(v || "").match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})\b/);
        return m ? iso(m[3].length === 2 ? 2000 + Number(m[3]) : m[3], m[2], m[1]) : null;
    }
    function anioComprobanteMalEscrito(anio, esperado) {
        const sinCerosIniciales = anio.replace(/^0+/, '');
        if (sinCerosIniciales.length === 3)
            return [...esperado].some((_, i) => esperado.slice(0, i) + esperado.slice(i + 1) === sinCerosIniciales);
        return anio.length === 4 && anio !== esperado && [...anio].sort().join('') === [...esperado].sort().join('');
    }
    function fechaComprobanteDeFila(celda, reserva) {
        if (/\b(?:today|now|hoy|ahora)\s*\(/i.test(celda?.formula || ''))
            return {fecha_comprobante:null, fecha_comprobante_variable:true};
        const guardada = celda?.fechaISO || null;
        const base = {fecha_comprobante:guardada};
        if (!reserva || celda?.formula || celda?.errorExcel) return base;
        const visible = celda?.valor?.trim() || '';
        const partes = visible.match(/^(\d{1,2})\s*[-/.]\s*(\d{1,2})(?:\s*[-/.]\s*(\d{2,4}))?$/);
        if (!partes) return base;
        const [,dia,mes,anio] = partes;
        const diaMes = iso(2000,mes,dia)?.slice(5);
        if (!diaMes || (guardada && guardada.slice(5) !== diaMes)) return base;

        const {fecha_checkin:ingreso,fecha_checkout:salida,fecha_ingreso_libro:registro} = reserva;
        const anioBloque = Number(ingreso.slice(0,4));
        const desde = registro && registro <= ingreso ? registro : ingreso;
        const fechaAnioBloque = iso(anioBloque,mes,dia);
        // La fecha del comprobante puede cruzar el año de ingreso.
        const enPeriodo = [fechaAnioBloque,iso(anioBloque - 1,mes,dia),iso(anioBloque + 1,mes,dia)]
            .filter(fecha => fecha && fecha >= desde && fecha <= salida);
        const anioVisibleValido = anio?.length === 2 || Number(anio) >= 1900;
        const explicita = guardada || (anioVisibleValido ? fechaTexto(visible.replace(/\s/g,'')) : null);
        let inferida;
        if (anio) {
            if (explicita && (enPeriodo.includes(explicita) || Math.abs(Number(explicita.slice(0,4)) - anioBloque) <= 1))
                return {fecha_comprobante:explicita};
            const corregidas = enPeriodo.filter(fecha => anioComprobanteMalEscrito(anio,fecha.slice(0,4)));
            if (corregidas.length === 1) inferida = corregidas[0];
        } else if (!enPeriodo.includes(guardada)) {
            if (enPeriodo.length === 1) inferida = enPeriodo[0];
            else if (!enPeriodo.length && fechaAnioBloque && fechaAnioBloque <= salida) inferida = fechaAnioBloque;
        }
        return inferida && inferida !== explicita ? {
            fecha_comprobante:inferida,
            ajuste_fecha_comprobante:{motivo:anio ? 'anio_mal_escrito' : 'anio_omitido',texto_original:visible,fecha_excel:guardada}
        } : {fecha_comprobante:explicita};
    }
    function direccion(r, c) {
        let col = "";
        for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) col = String.fromCharCode(65 + (n - 1) % 26) + col;
        return col + (r + 1);
    }
    function color(c) {
        if (!c || c.auto || c.noResuelto) return null;
        const indexed = ["000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF"];
        const base = typeof c.rgb === 'string' && /^(?:[a-f\d]{6}|[a-f\d]{8})$/i.test(c.rgb) ? c.rgb.slice(-6).toUpperCase() :
            c.rgb == null && Number.isInteger(c.indexed) && c.indexed >= 0 && c.indexed < 16 ? indexed[c.indexed % 8] : null;
        // Theme colors require the workbook theme. Unknown is safer than guessing.
        return c.tint ? null : base;
    }
    const textosUnicos = valores => [...new Map(valores.map(valor => [normalizar(valor), valor])).values()];
    function notasRojas(fragmentos, texto = '') {
        // Un cambio de tamaño de letra puede partir FULLDAY en varios tramos.
        // Ocultar sólo el campo completo manteniendo los índices de cada color.
        const sinRotulo = texto.replace(/(^|[/\r\n])[ \t]*full[ \t]*day[ \t]*(?=$|[/\r\n])/gi,
            campo => ' '.repeat(campo.length));
        if (sinRotulo === texto) return textosUnicos(fragmentos.filter(x => x.color === 'FF0000' && x.texto.trim()).map(x => x.texto.trim()));
        let inicio = 0;
        const notas = [];
        for (const f of fragmentos) {
            const desde = inicio;
            inicio += f.texto.length;
            if (f.color !== 'FF0000') continue;
            const parte = sinRotulo.slice(desde, inicio);
            const nota = parte === f.texto ? parte.trim() : parte.replace(/^[\s/]+|[\s/]+$/g, '');
            if (/[^\s/]/.test(nota)) notas.push(nota);
        }
        return textosUnicos(notas);
    }
    function releerNotasFullDay(r) {
        // Copias antiguas pueden traer los trozos del rótulo como notas. Sólo
        // reinterpretar con el texto original y la evidencia completa de color.
        const f = r?.formato;
        if (r?.tipo_estadia !== 'full_day' || !Array.isArray(f?.fragmentos) || !Array.isArray(f.notas) ||
            !f.notas.length || !Array.isArray(r.notas_importantes) || !f.notas.every(n => r.notas_importantes.includes(n)) ||
            !f.fragmentos.every(x => typeof x?.texto === 'string') || f.fragmentos.map(x => x.texto).join('') !== r.texto_original) return r;
        const notas = notasRojas(f.fragmentos, r.texto_original);
        if (JSON.stringify(notas) === JSON.stringify(f.notas) ||
            JSON.stringify(notasRojas(f.fragmentos)) !== JSON.stringify(f.notas)) return r;
        const otras = r.notas_importantes.filter(n => !f.notas.includes(n));
        return {...r, formato:{...f, notas}, notas_importantes:[...new Set([...notas, ...otras])]};
    }
    // Una copia anterior al lector de preparativos conserva la celda completa.
    // Solo recuperar campos ausentes con la misma evidencia en texto y color.
    // Nunca sustituir cantidades explícitas ni modificar notas o alertas.
    function releerFicha(r) {
        if (r?.tipo_estadia === 'full_day') return releerNotasFullDay(r);
        const f = r?.formato;
        if (r?.tipo_estadia !== 'alojamiento' || r.mascotas !== null ||
            'mascotas_por_perro' in r || 'camas_adicionales' in r ||
            r.tramos_mensuales?.length || r.continuidad_mensual_por_revisar ||
            r.ocupacion_contradictoria || r.advertencias?.length || f?.motivos_estado?.length ||
            !soloPreparacionAlojamiento(r.notas_importantes) || !Array.isArray(f?.fragmentos) ||
            !f.fragmentos.every(x => typeof x?.texto === 'string') ||
            f.fragmentos.map(x => x.texto).join('') !== r.texto_original) return r;
        const notas = JSON.stringify(r.notas_importantes);
        if (JSON.stringify(f.notas) !== notas || JSON.stringify(notasRojas(f.fragmentos)) !== notas) return r;
        // Una segunda indicación fuera del rojo puede negar o cambiar el pedido.
        const resto = f.fragmentos.filter(x => x.color !== 'FF0000').map(x => x.texto).join('');
        if (/mascota|perr|cama/.test(normalizar(resto))) return r;
        const texto = preparacionAlojamiento(separarCampos(r.texto_original));
        const pedido = preparacionAlojamiento(r.notas_importantes);
        if (texto.mascotas !== pedido.mascotas || texto.camas_adicionales !== pedido.camas_adicionales) return r;
        return {...r, ...texto};
    }
    function fuente(cell, estilos = [], titularEstadia = null) {
        const estilo = estilos[cell?.estiloId] || {};
        const runs = cell?.runs?.length ? cell.runs : [{ texto: cell?.valor || "", font: estilo.font }];
        const fragmentos = runs.map(run => ({ texto: run.texto, color: color(run.font?.color || estilo.font?.color) }));
        const textoFragmentos = fragmentos.map(f => f.texto).join('');
        // Un slash entre campos no expresa un estado. Google puede conservar su
        // estilo negro aunque todo el contenido de la reserva haya pasado a blanco.
        const contenido = x => /[^\s/]/.test(x.texto);
        const operativos = { "000000": "sin_checkin", "FFFFFF": "hospedada", "0000FF": "checked_out" };
        const principales = new Set(fragmentos.filter(x => contenido(x) && operativos[x.color]).map(x => x.color));
        const motivos = [];
        if (cell?.formatoCondicional) motivos.push('La celda tiene formato condicional no evaluado; sus colores visibles no están verificados.');
        if (cell?.formatoVerificado === false || estilo.formatoVerificado === false) motivos.push('No se pudo verificar el formato original de esta celda.');
        if (cell?.runs?.length && textoFragmentos !== String(cell.valor || ''))
            motivos.push('Los fragmentos de texto enriquecido no cubren exactamente el texto de la celda.');
        if (fragmentos.some(x => contenido(x) && ![...Object.keys(operativos),'FF0000','FFFF00'].includes(x.color)))
            motivos.push('Hay texto con color desconocido, automático, de tema sin resolver o ajeno al contrato.');
        if (principales.size > 1) motivos.push('El contenido combina colores de distintos estados operativos.');
        if (!principales.size) motivos.push('No hay texto principal negro, blanco o azul que determine el estado.');
        // Una nota azul/blanca nunca basta: el titular también debe acreditar el
        // mismo estado. Rojo y amarillo siguen siendo notas/deuda, sin inferencias.
        const candidatos = titularEstadia ? [{texto:titularEstadia}] : candidatosTitular(cell?.valor || '', true);
        if (candidatos.length === 1 && principales.size === 1) {
            const nombre = candidatos[0].texto, inicio = String(cell.valor).indexOf(nombre);
            let offset = 0;
            const titular = fragmentos.flatMap(f => {
                const desde = Math.max(inicio, offset), hasta = Math.min(inicio + nombre.length, offset + f.texto.length);
                const texto = hasta > desde ? f.texto.slice(desde-offset,hasta-offset) : '';
                offset += f.texto.length;
                return /\S/.test(texto) ? [{color:f.color}] : [];
            });
            if (inicio < 0 || !titular.length || titular.some(f => f.color !== [...principales][0]))
                motivos.push('El color del titular no confirma el estado; un color de una nota no determina ingreso ni salida.');
        }
        const estado = !motivos.length && principales.size === 1 ? operativos[[...principales][0]] : "no_determinado";
        return { estado, motivos_estado: motivos, fondo: color(estilo.fill?.fgColor), fragmentos,
            notas: notasRojas(fragmentos, textoFragmentos === String(cell?.valor || '') ? textoFragmentos : ''),
            pendientes: textosUnicos(fragmentos.filter(x => x.color === "FFFF00" && x.texto.trim()).map(x => x.texto.trim())) };
    }
    function notaOperativa(texto) {
        const t = normalizar(texto);
        return /^(?:(?:posible|posiblemente|aviso|nota|urgente)\s*[:.-]?\s+)?(?:late\s*check\s*out|mantencion|mantenimiento|no vender|bloquead[oa]|reparacion|reparar|fumigacion|pintura|trabajos?|fuera de servicio)\b/.test(t) ||
            /^(?:x|por|pendiente de|se debe|se requiere)\s+(?:coordinar|revisar|reparar|confirmar|habilitar)\b/.test(t);
    }
    function notaContextualReserva(textoNormalizado) {
        const nota = textoNormalizado.replace(/^(?:(?:hoy|manana|ayer)(?:\s+(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo))?|(?:el\s+)?(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo))\b[\s,:]+/, '');
        const etiqueta = /^(?:notas?|observaci(?:on|ones)|avisos?|comentarios?)(?:\s+de\s+(?:la\s+)?reserva)?\s*[:–—-]\s*\S/;
        const alerta = /^(?:ojo\s+(?:al|con|a\s+la)|(?:la\s+)?cabanas?\s+(?:con|sin|requieren?))\b/;
        const boda = /^(?:se\s+(?:casa(?:n|ron|ra|ran)?|caso)|recien\s+casad[oa]s?|son\s+los\s+novios|luna\s+de\s+miel)\b/;
        const propuestaMatrimonio = /^(?:propuesta(?:\s+de)?\s+matrimonio|pedida\s+de\s+mano)\b/;
        const celebracion = /^(?:(?:celebr(?:a|an|ar)|festej(?:a|an|ar))\s+(?:(?:su|sus|el|la|un|una)\s+)?(?:bodas?|matrimonio|cumpleanos|aniversarios?)\b|(?:bodas?|matrimonio|cumpleanos|aniversarios?)\s+(?:de\s+\S|cortesias?\b))/;
        const motivoCortesia = /^(?:(?:cortesias?|regalos?|obsequios?|decoracion|tortas?|flores|celebracion)\s+(?:de|por|para)\s+(?:(?:su|el|la|un|una)\s+)?(?:bodas?|matrimonio|cumpleanos|aniversarios?)|reserva\s+de\s+(?:regalo|cortesia))\b/;
        const entrega = /^se\s+(?:les?\s+)?(?:entr{1,2}eg(?:a(?:n|ron)?|o)|dej(?:a(?:n|ron)?|o)|dio)\b/;
        const tareaCortesia = /^(?:quieren?|llevar|dar|preparar|entregad[oa]s?|entrega(?:ron)?)\s+(?:de\s+)?(?:(?:las?|un(?:as?)?|sus?)\s+)?cortesias?\b/;
        return etiqueta.test(nota) || alerta.test(nota) || boda.test(nota) || propuestaMatrimonio.test(nota) || celebracion.test(nota) ||
            motivoCortesia.test(nota) || entrega.test(nota) || tareaCortesia.test(nota);
    }
    // Señales de lenguaje para distinguir al titular de una nota.
    function notaDeTitular(texto, posteriorADatos = false) {
        // Una aclaración entre paréntesis no convierte el nombre precedente en nota.
        const t = normalizar(texto).replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
        const accion = /^(?:(?:no|se(?:\s+les?)?)\s+)?(?:pedir|pidio|solicitar|mover|prestar|vender|tener|entregar|reponer|solicita(?:n)?|pide(?:n)?|requiere(?:n)?|presta(?:n)?|vendio|vende(?:n)?|tiene(?:n)?|dejar|coordinar|agregar|agendar|agendo|reservar|reservo|contratar|contrato|confirmo|consultar|consulto|preguntar|pregunto|explicar|explico|indicar|indico|informar|informo|preparar|enviar|revisar|esperar|llamar|avisar|llegara(?:n)?|llega(?:n)?|llegada|sale(?:n)?|salida)\b/;
        const estado = /\b(?:pendientes?|por pagar|pagad[oa]s?|confirmar|confirmad[oa]s?)\b/;
        const contexto = /\b(?:facturas?|boletas?|lena|cenas?|desayunos?|batas?|manager|camas?|cunas?|tinajas?|jacuzzi|tonel|masajes?|estacionamiento)\b/;
        const condicion = /^(?:sin\s+\p{L}+|trato\s+especial)\b|\b(?:temprano|tarde|late\s*check\s*out)\b/u;
        const objetos = /^(?:cortesias?|articulos?|art\.?|utensilios?\s+(?:de|para)\s+asado|ceniceros?|sacacorchos?|tenazas?|llaves?|chocolates?|espumantes?|batas?|lena|carbon)\b/;
        // Reconocer entregas de insumos sin descartar nombres por un apellido aislado.
        const entregaInsumos = /^(?:se(?:\s+les?)?\s+)?(?:hace\s+)?entr{1,2}eg(?:a|ad[oa]s?)\s+(?:de\s+)?(?:carbon|lena|utensilios?\s+(?:de|para)\s+asado|sacacorchos?|tenazas?|batas?|llaves?|ceniceros?)\b/;
        const tareaRecepcion = /^(?:se(?:\s+les?)?\s+)?(?:presto|entrego|colocar|afilar)\s+/.test(t) ||
            /^no\s+hacerles?\s+firmar\b/.test(t) || /\b(?:pedir|solicitar)\s+(?:rut|documento|telefono|correo)\b/.test(t);
        const insumosAdicionales = /^(?:implementos\s+(?:de\s+|para\s+)?asado|minipimer\b|mortero\b|tabla\s+de\s+picar\b)/.test(t);
        const noShow = /^(?:reserva\s+)?no\s*show$/.test(t);
        const acompanamientoMascota = /^(?:(?:viene|vienen|vendra|vendran|trae|traen|lleva|llevan|llega|llegan)\s+(?:con\s+)?|con\s+)(?:(?:\d+|un|una|dos|tres)\s+)?(?:mascotas?|perr(?:[oa]s?|it[oa]s?)|gat(?:[oa]s?|it[oa]s?)|conej(?:[oa]s?|it[oa]s?))\b/u;
        // Tras datos de la estadía, las frases preposicionales son contexto operativo.
        // La clasificación genérica conserva los nombres; la celda de estadía
        // identifica al primer titular válido sin reemplazarlo por campos posteriores.
        const contextoPosterior = posteriorADatos && /^(?:para|con|por|sobre|respecto a)\s+/.test(t);
        return notaOperativa(texto) || accion.test(t) || estado.test(t) || contexto.test(t) || condicion.test(t) || objetos.test(t) ||
            entregaInsumos.test(t) || tareaRecepcion || insumosAdicionales || noShow || acompanamientoMascota.test(t) ||
            notaContextualReserva(t) || contextoPosterior;
    }
    // El papel explícito de una persona prevalece sobre su apariencia de nombre.
    // Estas señales sólo clasifican texto del bloque de reserva: no crean servicios,
    // pagos ni bloqueos, ni toman datos prestados de una celda vecina.
    function rolNoTitular(texto, mejorado = true) {
        const t = normalizar(texto).replace(/[.:\s]+$/, '');
        const etiquetas = [
            ['aseo', /^(?:camarer[oa]|(?:responsable|encargad[oa])\s+(?:de|del)\s+aseo)\b/],
            ['profesional_servicio', /^(?:masajista|terapeuta|(?:responsable|encargad[oa])\s+del\s+servicio|atendid[oa]\s+por)\b/],
            ['pagador', /^(?:pagador[ae]?|(?:pago|abono)\s+(?:(?:realizado|hecho|efectuado)\s+)?por|(?:transferencia|transf)\s+de)\b/],
            ['intermediario', mejorado ? /^(?:booker\b|agencia\s*:|reserva\s+(?:hecha|realizada|efectuada)\s+por\b)/ : /^(?:booker\b|agencia\s*:)/],
            ['facturacion', mejorado ? /^(?:(?:razon\s+social|sociedad\s+comercial|datos\s+(?:de\s+)?facturacion)\b|empresa\s*:)/ : /^(?:(?:razon\s+social|sociedad\s+comercial|datos\s+de\s+facturacion)\b|empresa\s*:)/],
            ['acompanante', mejorado ? /^acompanantes?\b/ : /^acompanante\b/],
            ['contacto', /^(?:persona\s+de\s+contacto|contacto\s+de\s+la\s+reserva)\b/]
        ];
        for (const [rol, patron] of etiquetas) {
            const etiqueta = t.match(patron);
            if (etiqueta) return { rol, esperaNombre: etiqueta[0] === t };
        }
        const aseo = /^(?:(?:nota|aviso)\s*[:.-]\s*)?(?:(?:se\s+)?(?:realizo|realiza|realizar|hizo|hace|hacer|completo|completar)\s+(?:el\s+)?){0,1}(?:aseo|limpieza)\b/.test(t) ||
            /^[\p{L}][\p{L}\s.'’()-]+\s+(?:realizo|hizo|completo)\s+(?:el\s+)?(?:aseo|limpieza)\b/u.test(t);
        return aseo ? { rol: 'aseo', esperaNombre: /\bpor$/.test(t) } : null;
    }
    // Vocabulario de tareas observado en el Libro, nunca una lista de personas.
    // Se exige la frase administrativa o acción completa; un apellido aislado no
    // permite descartar a nadie. No interpreta estados, servicios ni pagos.
    function notaAdministrativaTitular(texto) {
        const t = normalizar(texto);
        // Algunas anotaciones del Libro llegan sin espacios desde Excel.
        if (/^revisar\s*(?:el\s*)?valor\s*(?:sin|con)\s*iva[.!]?$/u.test(t)) return true;
        const registro = /^(?:(?:check[\s-]*in|check[\s-]*out)(?:\s+(?:en\s+)?acordeon\b|\s+(?:cb|realizad[oa]|pendiente)\b)|reserva\s+(?:(?:en\s+)?acordeon|reagendada|realizada|modificada)\b)/;
        const tarifa = /^(?:(?:tarifa|descuento|precio)\s+(?:de\s+descuento|especial|autorizad[oa]|acordad[oa])\b|autorizado\s*por\b|se\s+le\s+respeta\s+(?:el\s+)?(?:precio|tarifa)\b)/;
        const gestion = /^(?:(?:se\s+(?:(?:les?|ne)\s+)?)?(?:presto|prestaron|entregaron|repuso|repone|guardo|puso)\s+|s\.?\s+entrego\b|(?:debe\s+)?present(?:a|o|ar)\s+(?:pdi|pasaporte|documento)\b|(?:dar\s+prioridad\s+en|extender\s+(?:una|\d+)\s+noche|modificada\s+la\s+estadia)\b)/;
        const objeto = /^(?:(?:saca\s*corchos?|descorchador|juguera|alargador|utensilios?|utencilios?|chispero|batas?|ceniceros?)\s+(?:prestad[oa]s?|entregad[oa]s?)\b|saca\s+corchos?\s*$|extra\s+de\s+carbon\b)/;
        const celebracion = /^(?:(?:atencion|atecion|cotesia)\s+(?:de\s+)?(?:aniversario|cumpleanos)\b|cumpleanos\s+(?:aval|respaldo)\b|(?:(?:posible|posiblemente)\s+)?pedida\s+de\s+matrimonio\b)/;
        const administrativo = /^(?:grupo\s+(?:agencia\s+de\s+viaje|familiar)\s*$|(?:numero\s+)?telefonico\s*$|numero\s+(?:de\s+)?telefono\s*$|check[\s-]*in\s+en\b|late\s+(?:x|por)\s+pagar\b|el\s+contrato\s+de\s+mascotas\b|(?:viene|vienen)\s+con\s+(?:un\s+conejo|dos\s+autos)\b|saca\s*corchos?\s*,|utencilios\s+de\s+parrilla\b|cobro\s+hecho\s+sin\s+iva\b|paga\s+diferencia\s+promo\b)/;
        return registro.test(t) || tarifa.test(t) || gestion.test(t) || objeto.test(t) || celebracion.test(t) || administrativo.test(t);
    }
    function clasificarFragmentos(texto, mejorado = true) {
        let humanoPrevio=false, datosPosteriores=false, rolPendiente=null, facturacion=false;
        const clasificar = texto => {
            const t=normalizar(texto);
            if (rolNoTitular(texto,mejorado)) return 'nota_operativa';
            // Canal de llegada, no un segundo huésped. Sólo el campo completo:
            // un nombre que contenga «Walk» sigue siendo candidato a titular.
            if (/^walk[\s-]*in$/.test(t)) return 'etiqueta';
            if (/^(?:(?:reserva\s+)?(?:airbnb|booking)|full\s*day|promo|voucher|lista arcoiris|libre|cliente frecuente|huesped frecuente|x hacer|por hacer|pendiente|sin titular|trato especial)\b/.test(t)) return 'etiqueta';
            if (notaDeTitular(texto, datosPosteriores) || mejorado && notaAdministrativaTitular(texto)) return 'nota_operativa';
            if (/^(?:telefono|celular|correo|email|rut|dni|id|documento|carnet|pasaporte|adultos?|ninos?|mascotas?|noches?|fecha|check\s*in|check\s*out|confirmad[oa]|pagad[oa]|reservad[oa]|sin abono|por confirmar|jacuzzi|tinaja|tonel|cuna|masaje|cama adicional|late\s*out|early\s*check\s*in)\b/.test(t) ||
                /@|\d/.test(texto) || /^[A-Z]{2,4}$/.test(texto)) return 'dato_estructurado';
            if (/^[\p{Lu}][\p{Ll}\p{M}]{2,}(?:[\p{Lu}][\p{Ll}\p{M}]{2,})+$/u.test(texto))
                return clasificar(texto.replace(/([\p{Ll}\p{M}])(?=\p{Lu})/gu,'$1 '));
            const patronComa=mejorado ? /^[\p{Lu}][\p{L}\p{M}.'’\p{Pd}]*(?:\s+[\p{L}\p{M}.'’\p{Pd}]+){0,3}\s*,\s*[\p{Lu}][\p{L}\p{M}.'’\p{Pd}]*(?:\s+[\p{L}\p{M}.'’\p{Pd}]+){0,3}$/u : /^[\p{Lu}][\p{L}\p{M}.'’-]*(?:\s+[\p{L}\p{M}.'’-]+){0,2}\s*,\s*[\p{Lu}][\p{L}\p{M}.'’-]*(?:\s+[\p{L}\p{M}.'’-]+){0,2}$/u;
            const patronNombre=mejorado ? /^[\p{L}][\p{L}\p{M}\s.'’()\p{Pd}]+$/u : /^[\p{L}][\p{L}\p{M}\s.'’()-]+$/u;
            return patronComa.test(texto) || (patronNombre.test(texto) && texto.split(/\s+/).length>=2) ? 'posible_titular' : 'otro';
        };
        const campos=separarCampos(texto).flatMap(campo=>{
            // Separar un nombre de su documento sólo ante una etiqueta explícita
            // o un RUT completo. Nunca desarmar el nombre de un pagador/personal.
            if (rolNoTitular(campo,mejorado)) return [campo];
            const limpio=campo.includes('@')?campo:campo.replace(/^[\s"“”«»•.\-–—]+/, '').replace(/[,"“”«»]+$/, '').trim();
            const junto=limpio.match(/^([\p{L}][\p{L}\p{M}\s.'’()-]+?)\s+(rut\s*:?\s*\d.*)$/iu) ||
                limpio.match(/^([\p{L}][\p{L}\p{M}\s.'’()-]+?)\s*:?\s*(\d{1,2}\.?\d{3}\.?\d{3}(?:-[\dkK]|[kK]))$/u);
            return junto&&clasificar(junto[1].trim())==='posible_titular'?[junto[1].trim(),junto[2]]:[limpio];
        });
        return campos.map((texto,posicion)=>{
            // «Nombre:» sólo identifica al titular al comienzo del bloque.
            // Una etiqueta de contacto, factura o acompañante posterior no cuenta.
            if(mejorado && posicion===0)texto=texto.replace(/^nombre\s*[:：]\s*(?=\p{L})/iu,'Titular: ');
            let tipo=clasificar(texto);
            const rolExplicito=rolNoTitular(texto,mejorado);
            // El bloque de facturación puede abarcar varias líneas. Sus nombres,
            // giro y dirección no son huéspedes. Sólo una nueva etiqueta de
            // titular o datos de estadía reabren el bloque de la reserva.
            if (/^(?:titular|hu[eéè]sped|nombre del titular)\s*[:：]/i.test(texto) || /^\d+\s*(?:adl|adlt|adultos?|noches?)\b/i.test(texto)) facturacion=false;
            if (mejorado && rolExplicito?.rol==='facturacion') facturacion=true;
            // «Camarero // Rosa Vega» y «Camarero: Rosa Vega» expresan el mismo rol.
            // Sólo consumir el campo inmediato; un dato intermedio rompe el vínculo.
            const nombreDelRol=rolPendiente && !rolExplicito &&
                (tipo==='posible_titular' || (tipo==='otro' && /^[\p{L}\p{M}]+$/u.test(texto)));
            const rol=rolExplicito?.rol || (facturacion ? 'facturacion' : nombreDelRol ? rolPendiente : null);
            if (nombreDelRol || facturacion) tipo='nota_operativa';
            rolPendiente=rolExplicito?.esperaNombre ? rolExplicito.rol : null;
            // FULL DAY admite nombre contiguo. Para un canal exigir separador
            // explícito («BOOKING - Ana Pérez»), y validar el sufijo como nombre.
            // Mantener intacta la celda original para notas, servicios y pagos.
            const nombreEtiquetado=texto.match(mejorado ? /^(?:titular|hu[eéè]sped|nombre del titular)\s*[:：]\s*(.+)$/i : /^(?:titular|hu[eéè]sped|nombre del titular)\s*:\s*(.+)$/i)?.[1].trim();
            const nombreConCanal=(texto.match(/^full\s*day\s+(.+)$/i) ||
                texto.match(/^(?:booking|airbnb|walk[\s-]*in)\s*[:–—-]\s*(.+)$/i) ||
                texto.match(/^promo\s+h(?:aiku|aku)\s+(?:[:–—-]\s*)?(.+)$/i))?.[1].trim();
            const nombreIndicado=nombreEtiquetado || nombreConCanal;
            const campoConNombre=nombreIndicado || texto;
            // Una nota explícita también puede estar junto al nombre en un solo campo.
            const juntoANota=campoConNombre.match(/^(.+?)(?:\s+[–—-]\s+|[:;]\s*)(\S.*)$/u) ||
                campoConNombre.match(/^(.+?)\s+\(([^()]+)\)$/u);
            const juntoAAdministracion=campoConNombre.match(/^(.+?)\s+[–—-]\s+(\S.*)$/u) || campoConNombre.match(/^(.+?)\s+\(([^()]+)\)$/u);
            const administracionAdjunta=mejorado && juntoAAdministracion && clasificar(juntoAAdministracion[1].trim())==='posible_titular' &&
                (notaAdministrativaTitular(juntoAAdministracion[2]) || /^(?:llega(?:ra)?|llegan)\s+tarde\b/.test(normalizar(juntoAAdministracion[2])));
            const notaAdjunta=juntoANota && notaContextualReserva(normalizar(juntoANota[2])) &&
                !notaContextualReserva(normalizar(campoConNombre));
            const nombre=notaAdjunta ? juntoANota[1].trim() : administracionAdjunta ? juntoAAdministracion[1].trim() : nombreIndicado;
            const nombreSimple=nombreEtiquetado && /^[\p{L}\p{M}]{3,}$/u.test(nombre) &&
                clasificar(nombre.toLowerCase())==='otro';
            if (!rol && nombre && (nombreSimple || clasificar(nombre)==='posible_titular')) {
                texto=nombre;
                tipo='posible_titular';
            }
            const t=normalizar(texto);
            if (tipo==='posible_titular') humanoPrevio=true;
            if (humanoPrevio && (tipo==='dato_estructurado' || /^(?:confirmad[oa]|pagad[oa]|reservad[oa])\b/.test(t))) datosPosteriores=true;
            return {texto,tipo,...(rol ? {rol} : {}),...(nombreEtiquetado && texto===nombre ? {titular_explicito:true} : {})};
        });
    }
    // Reconocer indicaciones de recepción solo al inicio de una estadía.
    // Una palabra aislada puede ser un apellido. Exigimos la acción y su
    // objeto, o una locución completa, y respetamos las etiquetas explícitas.
    function esIndicacionInicial(texto) {
        const t = normalizar(texto).replace(/[.!:,]+$/, '').replace(/^(?:por )?favor\s+/, '');
        return /^(?:traer|llevar|dejar|enviar)\s+(?:(?:las?|los?|unas?|unos?)\s+)?(?:copas?|vasos?|platos?|toallas?|frazadas?|almohadas?|cubiertos?)\b/.test(t) ||
            /^(?:no )?(?:tocar|presionar) (?:el )?(?:timbre|citofono)\b/.test(t) ||
            /^(?:viaja|viajan|viajara|viajaran) con (?:(?:un|una|dos|su|sus) )?(?:mascotas?|perr(?:it)?[oa]s?|gat(?:it)?[oa]s?)\b/.test(t) ||
            /^(?:(?:el )?porton (?:abierto|cerrado)|vista panoramica|detalles? de (?:las? )?(?:compras?|consumos?|pagos?))$/.test(t);
    }
    function analizarTitular(texto, reservaConFormato = false, mejorado = true, {titularAlInicio = false} = {}) {
        const porNombre=new Map();
        const fragmentos=clasificarFragmentos(texto,mejorado);
        let duplicados=0;
        for (const candidato of fragmentos) {
            if (candidato.tipo!=='posible_titular') continue;
            if (titularAlInicio && !porNombre.size && !candidato.titular_explicito && esIndicacionInicial(candidato.texto)) {
                candidato.tipo='nota_operativa';
                continue;
            }
            const nombre=normalizar(candidato.texto);
            if (!porNombre.has(nombre)) porNombre.set(nombre,candidato);
            else { duplicados++; if(mejorado && candidato.titular_explicito)porNombre.set(nombre,candidato); }
        }
        // Un nombre corto sin etiqueta necesita el bloque de reserva, más
        // ocupación y un dato de identidad escrito en la propia celda.
        const primero=fragmentos.find(x=>titularAlInicio
            ? !x.rol && !['etiqueta','nota_operativa','dato_estructurado'].includes(x.tipo)
            : x.tipo!=='etiqueta');
        if (reservaConFormato && primero?.tipo==='otro' && /^[\p{Lu}][\p{Ll}\p{M}]{2,}$/u.test(primero.texto)) {
            const datos=fragmentos.filter(f=>f.tipo==='dato_estructurado'&&!f.rol);
            const ocupacion=datos.some(f=>/^\d+\s*(?:adl|adlt|adultos?|noches?)\b/.test(normalizar(f.texto))) ||
                (titularAlInicio && leerOcupacion(texto).huespedes_total !== null);
            const contacto=datos.some(f=>/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(f.texto) ||
                /^\+\d[\d ()-]{7,}\d$/.test(f.texto) || Boolean(documentoDelLibro(f.texto)));
            if (ocupacion && contacto) porNombre.set(normalizar(primero.texto),{...primero,titular_parcial:true});
        }
        // Excel puede unir el final de una nota en color al nombre repetido.
        // Exigir que ese nombre completo aparezca por separado en la misma celda.
        const candidatos=[...porNombre].filter(([nombre])=>{
            const repetido=nombre.match(/^no\s+mover(?=\p{L})(.+)$/u)?.[1];
            const descartar=repetido && porNombre.has(repetido);
            if(descartar)duplicados++;
            return !descartar;
        }).map(([,candidato])=>candidato);
        const unicos=[];
        for (const candidato of candidatos) {
            const previo=unicos.findIndex(x=>mismaPersona(x.texto,candidato.texto));
            if (previo<0) unicos.push(candidato);
            else { duplicados++; if (candidato.titular_explicito && !unicos[previo].titular_explicito) unicos[previo]=candidato; }
        }
        // En una celda de estadía el Libro registra un único titular al inicio.
        // Los campos posteriores son contacto, personas, servicios o notas: no
        // compiten por la identidad. Este contrato no se aplica a comprobantes,
        // cancelaciones ni a la identificación genérica de texto sin contexto.
        if (titularAlInicio && unicos.length) {
            const inicial = fragmentos.find(f => !f.rol && candidatos.some(c => mismaPersona(f.texto,c.texto))) || unicos[0];
            const candidato = {...inicial, ...(candidatos.find(c => mismaPersona(inicial.texto,c.texto))?.titular_parcial ? {titular_parcial:true} : {})};
            return {version:2,estado:'identificado',candidatos:[candidato],
                criterio:candidato.titular_explicito?'etiqueta_explicita':candidato.titular_parcial?'nombre_parcial_con_contexto':'nombre_en_bloque',
                titular_al_inicio:true,duplicados_descartados:duplicados,
                roles_descartados:fragmentos.filter(f=>f.rol).length,motivos:[]};
        }
        const explicitos=unicos.filter(x=>x.titular_explicito);
        const salida=explicitos.length===1 ? unicos.filter(x=>x===explicitos[0]||!varianteTitular(x.texto,explicitos[0].texto)) : unicos;
        duplicados+=unicos.length-salida.length;
        const motivos=salida.length>1 ? [explicitos.length>1 ? 'Hay etiquetas de titular contradictorias; no se eligió una arbitrariamente.' :
            'Hay varios nombres sin un rol o una etiqueta que permita distinguir variantes de personas distintas.'] :
            !salida.length ? ['No hay un nombre identificable fuera de las notas y roles de otras personas.'] : [];
        if (salida.length>1 && salida.some((a,i)=>salida.slice(i+1).some(b=>varianteTitular(a.texto,b.texto))))
            motivos.push('El parecido sugiere una abreviación o errata, pero no confirma que sean la misma persona.');
        return {version:1,estado:salida.length===1?'identificado':salida.length?'ambiguo':'sin_titular',candidatos:salida,
            criterio:salida.length===1?(salida[0].titular_explicito?'etiqueta_explicita':salida[0].titular_parcial?'nombre_parcial_con_contexto':'nombre_en_bloque'):null,
            duplicados_descartados:duplicados,roles_descartados:fragmentos.filter(f=>f.rol).length,motivos};
    }
    function candidatosTitular(texto, reservaConFormato = false) {
        return analizarTitular(texto,reservaConFormato).candidatos;
    }
    function titular(texto) {
        // Las bajas y los comprobantes conservan su contrato anterior. Las
        // mejoras de titulares se aplican únicamente al bloque de reserva.
        const candidatos=analizarTitular(texto,false,false).candidatos;
        return candidatos.length===1?candidatos[0].texto:null;
    }
    function fechasRegistroReserva(texto) {
        const partes=separarCampos(texto), fechas=[];
        let servicioPrevio=false;
        for(const parte of partes) {
            const etiqueta=parte.match(/^(?:fecha\s+(?:de\s+)?(?:registro|reserva|ingreso\s+(?:al\s+)?libro))\s*:\s*(.+)$/i);
            if (etiqueta) {const f=fechaTexto(etiqueta[1]);if(f)fechas.push(f);continue;}
            if (conceptosDeServicio(parte).some(c=>!['cama_adicional','cuna'].includes(c))) servicioPrevio=true;
            // Una fecha dentro de una nota o después de iniciar un servicio no
            // es la fecha administrativa de la reserva ni resuelve su geometría.
            if (!servicioPrevio && /^\d{1,2}[-/.]\d{1,2}[-/.](?:\d{2}|\d{4})(?:\s+[A-Z]{2,4})?$/i.test(parte)) {
                const f=fechaTexto(parte);if(f)fechas.push(f);
            }
        }
        return [...new Set(fechas)];
    }
    function declaracionesNochesReserva(texto) {
        // `cab6/1noche` es un concepto financiero histórico, no una declaración
        // de duración. El resto de los slash sí separa datos de la reserva.
        const cantidades = [];
        for (const bloque of String(texto || '').split(/\s*\/{2,}\s*|\r?\n/)) {
            const fragmentos = String(bloque).split(/\s*\/\s*/).map(x => x.trim()).filter(Boolean);
            for (let i = 0; i < fragmentos.length; i++) {
                const match = normalizar(fragmentos[i]).match(/^(\d+)\s*(?:noches?|ncohes?)$/);
                if (match && !/^cab(?:ana)?\s*\d+$/i.test(normalizar(fragmentos[i - 1]))) cantidades.push(Number(match[1]));
            }
        }
        return cantidades;
    }
    function declaracionNochesReserva(texto) {
        const cantidades = [...new Set(declaracionesNochesReserva(texto))];
        return cantidades.length === 1 ? cantidades[0] : null;
    }
    function extensionNochesReserva(texto) {
        const extensiones = [];
        const patron = /(?:^(?:se\s+)?(?:extiende|exteinde)|\b(?:(?:se\s+)?extendio|(?:se\s+)?agrego|(?:pidio|solicito)\s+(?:extender|agregar)))\s+(\d+|una)\s*noches?\b/g;
        for (const fragmento of separarCampos(texto)) {
            for (const match of normalizar(fragmento).matchAll(patron)) extensiones.push(match[1]==='una'?1:Number(match[1]));
        }
        return { cantidad: extensiones.length === 1 ? extensiones[0] : null, ambigua: extensiones.length > 1 };
    }
    function titularPago(texto) {
        const partes = separarCampos(texto);
        const candidatosPago=t=>analizarTitular(t,false,false).candidatos;
        const explicitos=partes.filter(x=>/^(?:titular|hu[eéè]sped|nombre del titular)\s*:/i.test(x)).flatMap(candidatosPago);
        if (explicitos.length) return explicitos.every(x=>mismaPersona(x.texto,explicitos[0].texto)) ? explicitos[0].texto : null;
        const candidato = partes.find(x => !/^(full\s*day|promo\b|voucher\b|lista arcoiris|booking\b)/.test(normalizar(x)));
        if (!candidato || /^(?:pago|abono|transf(?:erencia)?|debito|credito|tarjeta|web\s*pay|efectivo|folio|bovtar|bove|cod\.?\s*aut)\b/.test(normalizar(candidato))) return null;
        const nombre=candidatosPago(candidato)[0]?.texto;
        if (nombre) return nombre;
        const corto=/^[\p{L}\p{M}]{3,}$/u.test(candidato) && clasificarFragmentos(candidato,false)[0]?.tipo==='otro';
        return corto && /\b(?:folio|bovtar|cod\.?\s*aut\.?|autorizaci[oó]n)\b/i.test(texto) ? candidato : null;
    }
    const textoTitular = v => normalizar(v).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    function clavesTitular(valor) {
        const texto=textoTitular(valor);
        if (!texto) return [];
        if (/\p{N}/u.test(texto)) return [`literal:${texto}`];
        const partes=texto.split(' ');
        // Admite el orden del Libro y el de un comprobante, aunque falte un espacio.
        return [`palabras:${[...partes].sort().join(' ')}`,...partes.map((_,i)=>
            `letras:${partes.slice(i).concat(partes.slice(0,i)).join('')}`)];
    }
    function mismaPersona(a, b) {
        const na=textoTitular(a),nb=textoTitular(b);
        if (!na || !nb) return false;
        if (na===nb) return true;
        if (na.replaceAll(' ','').length!==nb.replaceAll(' ','').length) return false;
        const claves=new Set(clavesTitular(na));
        return clavesTitular(nb).some(k=>claves.has(k));
    }
    function reservaYCancelacionCoinciden(reserva, cancelacion) {
        if (cancelacion?.bloque !== 'CANCELACIONES' || !reserva.fecha_checkin ||
            reserva.fecha_checkin !== cancelacion.fecha_checkin) return false;
        const documentoReserva = documentoCanon(reserva.rut_documento, reserva.tipo_documento);
        const documentoCancelacion = documentoCanon(cancelacion.rut_documento, cancelacion.tipo_documento);
        if (documentoReserva && documentoCancelacion) return documentoReserva === documentoCancelacion;
        return mismaPersona(reserva.titular, cancelacion.titular);
    }
    function errataTitular(a,b) {
        if (Math.min(a.length,b.length)<4 || Math.abs(a.length-b.length)>1) return false;
        const [larga,corta]=a.length>=b.length?[a,b]:[b,a];
        let i=0;
        while (i<corta.length && larga[i]===corta[i]) i++;
        if (larga.length!==corta.length) return larga.slice(i+1)===corta.slice(i);
        return larga.slice(i+1)===corta.slice(i+1) ||
            (larga[i]===corta[i+1] && larga[i+1]===corta[i] && larga.slice(i+2)===corta.slice(i+2));
    }
    // Una abreviatura o errata orienta la asociación. La evidencia independiente
    // de la reserva o del comprobante se comprueba en quien consume el resultado.
    function varianteTitular(a,b) {
        if (mismaPersona(a,b)) return 'equivalente';
        const partes=v=>{
            const texto=textoTitular(v);
            return /\p{N}/u.test(texto) ? [] : texto.split(' ').filter(x=>x&&!/^(?:de|del|la|las|los|y)$/.test(x));
        };
        const restantes=partes(b),faltantes=[];
        let compartido=false;
        for (const parte of partes(a)) {
            const i=restantes.indexOf(parte);
            if (i<0) faltantes.push(parte);
            else {
                restantes.splice(i,1);
                if (parte.length>=3) compartido=true;
            }
        }
        if (!compartido) return null;
        if (!faltantes.length || !restantes.length) return 'abreviado';
        return faltantes.length===1 && restantes.length===1 && errataTitular(faltantes[0],restantes[0]) ? 'errata' : null;
    }
    function monto(v) {
        if (typeof v === "number") return Number.isSafeInteger(v) && v >= 0 ? v : null;
        let t = String(v || "").replace(/CLP|\$|\s/gi, "");
        if (/^\d{1,3}([.,]\d{3})+$/.test(t)) t = t.replace(/[.,]/g, "");
        return /^\d+$/.test(t) ? Number(t) : null;
    }
    function segmentosConceptoPago(texto) {
        return separarCampos(texto).flatMap(parte => parte.split(/\s*(?:[+;&]|\s[-–—]\s)\s*/))
            .map(parte => parte.trim()).filter(Boolean);
    }
    function importeConceptoPago(parte) {
        const match = parte.match(/^(.+?)\s*[:=]?\s*\$\s*(\d+(?:[.,]\d{3})*)$/);
        return match ? { concepto: match[1].trim(), monto: monto(match[2]) } : null;
    }
    function interpretarConceptoPago(valor, detalle) {
        const concepto = normalizar(valor);
        if (!concepto || /\b(?:penalidad|reembolso|devolucion|nota de credito)\b/.test(concepto)) return null;
        const partes = segmentosConceptoPago(valor);
        const esCabana = texto => /^cab(?:ana)?[.\s]*[1-9]\d*$/.test(texto);
        const esOcupacion = texto => /^[1-9]\d*\s*(?:adl|adlt|adult[oa]s?|pax|personas?|nin[oa]s?|chld|mascotas?)$/.test(texto);
        const esNoche = texto => /^[1-9]\d*\s*noches?$/.test(texto);
        const esAlojamiento = texto => /^(?:alojamiento|arriendo|(?:abono|anticipo)\s+(?:(?:de|para)(?:\s+(?:la|el))?\s+)?(?:reserva|alojamiento))$/.test(texto);
        const esFullDay = texto => /^full\s*day$/.test(texto);
        const esPromo = texto => /^promo\s+(?:haiku|haku)$/.test(texto);
        const etiquetas = partes.map(parte => normalizar(importeConceptoPago(parte)?.concepto || parte));
        const cantidadesNoches = new Set(etiquetas.filter(esNoche).map(etiqueta => Number.parseInt(etiqueta, 10)));
        if (cantidadesNoches.size > 1)
            return { tipo: 'otro', motivo: 'El concepto indica cantidades de noches contradictorias. Verifica a qué corresponde el comprobante.' };
        const alojamiento = etiquetas.some(etiqueta => esNoche(etiqueta) || esAlojamiento(etiqueta));
        const fullDay = etiquetas.some(esFullDay);
        const promo = /\bpromo(?:cion)?\b/.test(concepto);
        const esServicio = texto => conceptosDeServicio(texto).length || /\b(?:lena|carbon|desayunos?|queque|pan|huevos?)\b|\bearly[\s-]*(?:check[\s-]*)?in\b/.test(texto);
        const servicio = etiquetas.some(esServicio);
        const tieneEstadia = alojamiento || fullDay || /\b(?:alojamiento|arriendo|[1-9]\d*\s*noches?|full\s*day)\b/.test(concepto);
        if (servicio && (tieneEstadia || promo)) {
            const leerImportes = (fragmentos, origen) => fragmentos.flatMap(fragmento => {
                const importe = importeConceptoPago(fragmento);
                const etiqueta = normalizar(importe?.concepto);
                const tipo = esNoche(etiqueta) || esAlojamiento(etiqueta) ? 'alojamiento' : esServicio(etiqueta) ? 'servicio' : null;
                return importe && tipo && Number.isSafeInteger(importe.monto) && importe.monto > 0 ?
                    [{ ...importe, tipo_movimiento: tipo, evidencia_importe: origen }] : [];
            });
            const importesConcepto = leerImportes(partes, 'concepto');
            const importesDetalle = leerImportes(segmentosConceptoPago(detalle), 'detalle');
            const firma = importes => importes.map(parte => [parte.tipo_movimiento === 'alojamiento' ? 'alojamiento' : normalizar(parte.concepto),
                parte.monto].join(':')).sort().join('|');
            const conflicto = importesConcepto.length && importesDetalle.length && firma(importesConcepto) !== firma(importesDetalle);
            return { tipo: 'mixto', aplicaciones: importesConcepto.length ? importesConcepto :
                importesDetalle, servicios: etiquetas.filter(esServicio), conflicto_desglose: Boolean(conflicto),
                desglose_comprobable: alojamiento && !fullDay && !promo && etiquetas.every(etiqueta =>
                    esCabana(etiqueta) || esOcupacion(etiqueta) || esNoche(etiqueta) || esAlojamiento(etiqueta) || esServicio(etiqueta)) };
        }
        if (promo && (!alojamiento || fullDay || !etiquetas.every(etiqueta =>
            esPromo(etiqueta) || esCabana(etiqueta) || esOcupacion(etiqueta) || esNoche(etiqueta) || esAlojamiento(etiqueta)))) {
            return { tipo: 'otro', motivo: 'La mención de una promoción no identifica el cargo. Comprueba el concepto y el destino del comprobante.' };
        }
        if (alojamiento && (promo || !etiquetas.some(esCabana) && !/^(?:alojamiento|arriendo)\b/.test(concepto)) && etiquetas.every(etiqueta =>
            esPromo(etiqueta) || esOcupacion(etiqueta) || esNoche(etiqueta) || esAlojamiento(etiqueta) || esCabana(etiqueta))) {
            return { tipo: 'alojamiento', requiere_verificacion: true, promo };
        }
        if (!tieneEstadia && servicio && etiquetas.some(esCabana)) return { tipo: 'servicio' };
        return null;
    }
    function evidenciaCobroServicio(t) {
        return /\b(?:x|por)\s+(?:cobrar|pagar)\b|\bpendiente\s+(?:(?:de|por)\s+)?(?:pago|pagar|cobro|cobrar)\b|\b(?:pago|cobro)\s+pendiente\b|\bpagad[oa]s?\b|\bcobrarle\b/.test(t);
    }
    const SEMANTICA_SERVICIO = Object.freeze({
        NO_SERVICIO: "NO_SERVICIO", SERVICIO_REAL: "SERVICIO_REAL", CONSULTA_SERVICIO: "CONSULTA_SERVICIO",
        SERVICIO_DESCARTADO: "SERVICIO_DESCARTADO", AMBIGUO: "AMBIGUO"
    });
    const INTENCION_FINANCIERA = Object.freeze({ CORTESIA: "CORTESIA", COBRABLE: "COBRABLE", NO_DETERMINADA: "NO_DETERMINADA" });
    // El Libro también usa los nombres del catálogo escritos juntos.
    const PATRON_JACUZZI = /\b(?:tinaja)?(?:jacuzzi|jacussi|jacusi)\b/;
    const PATRON_TONEL = /\b(?:tinaja)?tonel(?:es)?\b|\btinajas?\b[^.;]{0,28}\bmadera\b/;

    function conceptosDeServicio(texto) {
        const t = normalizar(texto), hallados = [];
        if (PATRON_JACUZZI.test(t)) hallados.push("jacuzzi");
        if (PATRON_TONEL.test(t)) hallados.push("tonel");
        if (/\btinajas?\b/.test(t) && !hallados.some(x => x === "jacuzzi" || x === "tonel")) hallados.push("tinaja");
        if (/\blate[\s-]*(?:check[\s-]*)?out\b/.test(t)) hallados.push("lateout");
        if (/\bcama\s*adicional\b|\bcamaadicional\b/.test(t)) hallados.push("cama_adicional");
        if (/\bcuna\b/.test(t)) hallados.push("cuna");
        // La profesión no declara una prestación: masajista/terapeuta por sí
        // solos no crean un masaje, aunque incluyan un nombre o un horario.
        if (/\bmasaj(?!istas?\b)\w*\b|\b(?:descontractur\w*|descontratur\w*|relajant\w*|reljant\w*|holistic\w*|terapeut(?!as?\b)\w*)\b/.test(t)) hallados.push("masaje");
        return [...new Set(hallados)];
    }

    function esNotaPrecaucionMasaje(texto) {
        const nota = normalizar(texto).match(/^(?:ojo\s+(?:en|con|al)|precaucion\s+(?:en|con|para))\s+(?:(?:el|los)\s+)?masajes?\s*[:–—-]\s*(.+)$/);
        return Boolean(nota && !/^(?:agendar|reservar|programar|confirmar|solicitar|\d+\s+masajes?)\b/.test(nota[1]));
    }

    function horasDeServicio(texto) {
        const sinFechas = normalizar(leerFechasConBarraRepetida(texto, () => ' ')).replace(/\b\d{1,2}[-/]\d{1,2}(?:[-/.](?:\d{2}|\d{4}))?\b|\b\d{1,2}\.\d{1,2}\.(?:\d{2}|\d{4})\b/g, " ");
        const horas = [];
        // HR/HRS y HRA/HRAS son la misma abreviatura; el texto original se conserva.
        // Un solo token consume hora, minutos y sufijo: "7:15 PM" nunca
        // produce 07:15 y otro horario falso desde el minuto "15 PM".
        for (const m of sinFechas.matchAll(/\b(\d{1,2})(?:\s*[:.,]\s*(\d{2}))?(?:\s*(am|pm|hra?s?|hs|h))?\b/g)) {
            if (m[2] == null && !m[3]) continue; // Un número suelto no es un horario.
            if (/\d\s*[:.,]\s*$/.test(sinFechas.slice(0, m.index))) continue;
            // «1HRA TINAJA ... 22:15» declara duración, no inicio a la 01:00.
            // Se conservan las horas explícitas: «a la 1 HR» y «1:00».
            if (m[1] === '1' && m[2] == null && /^(?:hra?s?|hs|h)$/.test(m[3] || '') &&
                !esHoraProgramada(sinFechas,m.index) &&
                /^\s*(?:de\s+)?(?:(?:tinaja)?(?:tonel|jacuzzi|jacussi|jacusi)|tinaja|masaje)\b/.test(sinFechas.slice(m.index+m[0].length))) continue;
            let hora = Number(m[1]);
            const minuto = Number(m[2] || 0), meridiano = m[3] === 'am' || m[3] === 'pm';
            if (minuto > 59 || (meridiano ? hora < 1 || hora > 12 : hora > 23)) continue;
            if (meridiano) hora = hora % 12 + (m[3] === 'pm' ? 12 : 0);
            horas.push(`${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}`);
        }
        return [...new Set(horas)];
    }

    function clasificarIntencionFinanciera(texto) {
        const t = normalizar(texto), evidencias = [];
        const cortesia = /\bco+rtesia\b|\bregalo\b/.test(t);
        const cobrable = evidenciaCobroServicio(t) || /(?:\$\s*\d|\bclp\s*\$?\s*\d)/.test(t);
        if (cortesia) evidencias.push("cortesía explícita");
        if (cobrable) evidencias.push("cobro explícito");
        return { intencion: cortesia && !cobrable ? INTENCION_FINANCIERA.CORTESIA : cobrable && !cortesia ? INTENCION_FINANCIERA.COBRABLE : INTENCION_FINANCIERA.NO_DETERMINADA, evidencias };
    }

    function pendienteDeCoordinarOConfirmar(texto) {
        const t = normalizar(texto);
        return /\b(?:x|por|sin)\s+(?:coordinar|confirmar)(?:\s+(?:el\s+)?horario)?\b/.test(t) ||
            /\bpendiente\s+(?:de|por)\s+(?:coordinar|confirmar|coordinacion|confirmacion)\b/.test(t) ||
            /\bcoordinar\s+(?:(?:el\s+)?horario|con\s+(?:el\s+|la\s+)?huesped)\b/.test(t);
    }

    function normalizarPosicional(texto) {
        return String(texto || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    }

    function tipoMasaje(texto) {
        const t = normalizar(texto);
        if (/\b(?:descontractur\w*|descontratur\w*)\b/.test(t)) return "descontracturante";
        // Equivalencia explícita de negocio: en el Libro, Relajante y
        // Holístico son nombres operacionales del masaje Terapéutico.
        if (/\b(?:relajant\w*|reljant\w*|holistic\w*|terapeut(?!as?\b)\w*)\b/.test(t)) return "terapeutico";
        return null;
    }

    function esHoraProgramada(texto, indice) {
        return /(?:\ba|\bdesde|\bhasta)\s+las?\s*$/.test(normalizar(String(texto || "").slice(Math.max(0, indice - 24), indice)));
    }

    function duracionMasaje(texto) {
        const original = String(texto || ""), t = normalizar(original);
        const minutos = t.match(/\b(30|60)\s*min(?:uto)?s?\b/);
        if (minutos) return Number(minutos[1]);
        for (const hora of t.matchAll(/\b(?:1|una)\s*(?:hora|hra?s?|h)\b/g)) if (!esHoraProgramada(original, hora.index)) return 60;
        if (/\bmedia\s+hora\b/.test(t)) return 30;
        if (/\bde\s+hora\b/.test(t)) return 60;
        return null;
    }

    function textoSinHorasParaFecha(texto) {
        // 10.00 y 10.30 son relojes: el segundo componente no puede ser un mes.
        const fechas = leerFechasConBarraRepetida(texto, (_, d, m, a) => [d,m,a].join('/'));
        return normalizar(fechas).replace(/[\u2010-\u2015\u2212\uFE63\uFF0D]/g, '-').replace(
            /\b(?:a|desde|hasta)\s+las?\s+(?:[01]?\d|2[0-3])[:.,][0-5]\d\b|\b(?:1[0-2]|0?[1-9])[:.,][0-5]\d\s*(?:am|pm)\b|\b(?:[01]?\d|2[0-3])[:.,][0-5]\d\s*(?:hra?s?|hs|h)\b|(?<!\d\.)\b(?:[01]?\d|2[0-3])\.(?:00|1[3-9]|[2-5]\d)(?!\.\d)\b/g, ' ');
    }

    function textoSinDuracionMasaje(texto) {
        const original = String(texto || "");
        return original.replace(/\b(?:1|una)\s*(?:hora|hra?s?|h)\b/gi, (valor, indice) =>
            esHoraProgramada(original, indice) ? valor : " ".repeat(valor.length));
    }

    function nombreProfesional(texto) {
        const limpio = String(texto || "").replace(/^\s*con\s+/i, "").replace(/\s+/g, " ").trim();
        const canon = { monica: "Mónica", josefina: "Josefina", "josefina mellado": "Josefina Mellado", tessy: "Tessy" };
        const conocido = canon[normalizar(limpio)];
        if (conocido) return conocido;
        return limpio.split(" ").filter(Boolean).map(p => p.charAt(0).toLocaleUpperCase("es-CL") + p.slice(1).toLocaleLowerCase("es-CL")).join(" ");
    }

    function profesionalesMasaje(texto) {
        const original = String(texto || ""), salida = [];
        const patron = /\bcon\s+(.+?)(?=\s+(?:a\s+las?|desde\s+las?|por\s+pagar|x\s+pagar|s[áa]b(?:ado)?|domingo|lunes|martes|mi[ée]rcoles|jueves|viernes|\d{1,2}\s*[-/.]\s*\d{1,2})|[,.;()]|$)/giu;
        for (const coincidencia of original.matchAll(patron)) {
            const partes = coincidencia[1].split(/\s+y\s+(?:con\s+)?|\s*\/\s*/i)
                .map(nombreProfesional).filter(nombre => nombre && !/\d/.test(nombre));
            salida.push(...partes);
        }
        return [...new Set(salida)];
    }

    function anclasMasaje(texto) {
        const t = normalizarPosicional(texto).replace(/\b\d{1,2}\s*[-/.–—−]\s*\d{1,2}(?:\s*[-/.–—−]\s*(?:\d{2}|\d{4}))?\b/g, valor => " ".repeat(valor.length));
        const anclas = [];
        const masajes = /(?:\b(\d+)\s+)?\bmasajes?\b(?:\s+(relajant\w*|reljant\w*|holistic\w*|descontractur\w*|descontratur\w*|terapeut\w*))?/g;
        for (const m of t.matchAll(masajes)) {
            const resto = t.slice(m.index + m[0].length);
            if (!m[1] && !m[2] && /^\s+(?:por|x)\s+(?:pagar|cobrar)\b/.test(resto)) continue;
            anclas.push({ indice: m.index, fin: m.index + m[0].length, cantidad: m[1] ? Number(m[1]) : null, prestacion: true });
        }
        const tiposSueltos = /(?:\b(\d+)\s+)?\b(descontractur\w*|descontratur\w*|relajant\w*|reljant\w*|holistic\w*|terapeut\w*)\b/g;
        for (const m of t.matchAll(tiposSueltos)) {
            if (anclas.some(a => m.index >= a.indice && m.index < a.fin)) continue;
            anclas.push({ indice: m.index, fin: m.index + m[0].length, cantidad: m[1] ? Number(m[1]) : null, prestacion: Boolean(m[1]) });
        }
        return anclas.sort((a, b) => a.indice - b.indice);
    }

    function inicioUnidadMasaje(texto, indice) {
        const previo = String(texto || "").slice(0, indice);
        const conector = previo.match(/\b(?:y|e)\s*$/i);
        return conector ? indice - conector[0].length : indice;
    }

    function cantidadMasaje(segmento, cantidadAncla) {
        const t = normalizar(segmento);
        const porUnidad = t.match(/\bc\s*\/\s*u\s*x\s*(\d+)\b/);
        if (porUnidad) return Number(porUnidad[1]);
        const multiplicador = t.match(/\bx\s*(\d+)\b/);
        if (multiplicador) return Number(multiplicador[1]);
        if (Number.isInteger(cantidadAncla) && cantidadAncla > 0) return cantidadAncla;
        if (/\bmasaje\b/.test(t)) return 1;
        return null;
    }

    function masajesSimultaneos(texto) {
        return /\bsimultane(?:o|a|os|as)\b/.test(normalizar(texto)
            .replace(/\b(?:no\s+(?:son\s+)?|sin\s+)simultane(?:o|a|os|as)\b/g, ''));
    }

    function turnosExplicitosMasaje(texto, horas, cantidad) {
        if (cantidad !== 2 || horas.length !== 2) return null;
        const t = normalizar(texto);
        const reloj = String.raw`\d{1,2}(?:\s*[:.,]\s*\d{2})?(?:\s*(?:am|pm|hra?s?|hs|h))?`;
        const par = t.match(new RegExp(String.raw`(?<![\d:.,])\b${reloj}\b\s+(?:y|e)\s+(?:(?:a\s+)?las?\s+)?${reloj}\b(?![.:,]\d)`));
        if (!par || /\b(?:entre|de|desde)\s+(?:las?\s+)?$/.test(t.slice(0, par.index))) return null;
        const turnos = horasDeServicio(par[0]);
        return turnos.length === 2 && turnos.every((hora, i) => horas[i] === hora) ? turnos : null;
    }

    function inferirTurnosMasaje(unidades, original, simultaneos) {
        const conHora = unidades.filter(u => u.hora), primera = unidades[0];
        if (pendienteDeCoordinarOConfirmar(original) || conHora.length !== 1 ||
            unidades.some(u => !u.ancla_prestacion || !u.duracion_minutos || u.hora_fin || u.turnos_explicitos)) return;
        const hora = conHora[0].hora;
        const [h, m] = hora.split(':').map(Number), inicio = h * 60 + m;
        const reloj = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
        if (unidades.length === 1) {
            const { cantidad, duracion_minutos } = primera;
            if (!Number.isInteger(cantidad) || cantidad < 2 || inicio + cantidad * duracion_minutos >= 1440) return;
            primera.turnos_masaje = Array.from({ length: cantidad }, (_, i) => reloj(inicio + (simultaneos ? 0 : i * duracion_minutos)));
            return;
        }
        // Sólo secuencias de prestaciones enlazadas en el mismo fragmento.
        // Una hora en la segunda prestación es común si declara «comenzando».
        if (simultaneos || unidades.some(u => u.cantidad !== 1) ||
            !unidades.slice(1).every((u, i) => /^(?:y|e)\s/i.test(u.texto) || /&\s*$/.test(unidades[i].texto)) ||
            conHora[0] !== primera && !/\bcomenzando\s+a\s+las?\b/.test(normalizar(conHora[0].texto))) return;
        const fechas = textoSinHorasParaFecha(original).match(/\b(?:para\s+)?el\s+\d{1,2}\b|\b\d{1,2}[-/.]\d{1,2}(?:[-/.]\d{2,4})?\b/g) || [];
        if (new Set(fechas).size > 1 || inicio + unidades.reduce((s, u) => s + u.duracion_minutos, 0) >= 1440) return;
        let turno = inicio;
        for (const unidad of unidades) {
            unidad.hora = reloj(turno);
            unidad.inicio_secuencia_masaje = hora;
            turno += unidad.duracion_minutos;
        }
    }

    function distribuirDuracionMasaje(unidades) {
        if (unidades.length !== 2 || !unidades.every(u => u.ancla_prestacion && u.cantidad === 1)) return;
        const [primera, segunda] = unidades;
        const medida = String.raw`(?:30|60)\s*min(?:uto)?s?|(?:1|una)\s*(?:hora|hra?s?|h)|media\s+hora`;
        const patron = new RegExp(String.raw`\b(?:amb[oa]s\s+(?:de\s+)?(?:${medida})|(?:de\s+)?(?:${medida})\s+(?:cada\s+un[oa]|c\s*\/\s*[ud]))\b`, 'gi');
        const declaraciones = [...segunda.texto.matchAll(patron)].filter(m => !esHoraProgramada(segunda.texto, m.index));
        if (!declaraciones.length) return;

        const [declaracion] = declaraciones;
        const nombrePropio = profesionalesMasaje(segunda.texto.slice(0, declaracion.index));
        if (nombrePropio.length) segunda.profesionales = nombrePropio;
        const textoPropio = segunda.texto.replace(patron, (valor, indice) =>
            esHoraProgramada(segunda.texto, indice) ? valor : ' '.repeat(valor.length));
        const propias = [primera.duracion_minutos, duracionMasaje(textoPropio)];
        const duracion = duracionMasaje(declaracion[0]);
        if (declaraciones.some(m => duracionMasaje(m[0]) !== duracion) || propias.some(n => n != null && n !== duracion)) {
            for (const [i, unidad] of unidades.entries()) {
                unidad.duracion_minutos = propias[i];
                unidad.conflictos_masaje = ['Información contradictoria de duración del masaje.'];
            }
            return;
        }
        const inicio = segunda.posicion_inicio + declaracion.index;
        for (const unidad of unidades) {
            unidad.duracion_minutos = duracion;
            unidad.duracion_compartida = { texto: declaracion[0], inicio, fin: inicio + declaracion[0].length };
        }
    }

    function unidadesMasajeOriginales(texto) {
        const original = String(texto || "").trim(), anclas = anclasMasaje(original);
        if (!anclas.length) return [];
        const financieraDeclarada = clasificarIntencionFinanciera(original);
        // Regla operacional confirmada: un masaje real siempre es cobrable. Una
        // cortesía explícita se conserva como contradicción para que scope-v2 la
        // detenga; nunca se transforma silenciosamente en un masaje gratuito.
        const financiera = financieraDeclarada.intencion === INTENCION_FINANCIERA.NO_DETERMINADA
            ? { intencion: INTENCION_FINANCIERA.COBRABLE, evidencias: [...financieraDeclarada.evidencias, "masaje cobrable por regla de negocio"] }
            : financieraDeclarada;
        const inicios = anclas.map((a, i) => i === 0 ? 0 : inicioUnidadMasaje(original, a.indice));
        const unidades = anclas.map((ancla, indice) => {
            const segmento = original.slice(inicios[indice], inicios[indice + 1] ?? original.length).trim();
            const textoHorario = textoSinDuracionMasaje(segmento);
            const horas = horasDeServicio(textoHorario);
            const cantidad = cantidadMasaje(segmento, ancla.cantidad);
            const turnos = turnosExplicitosMasaje(textoHorario, horas, cantidad);
            const profesionales = profesionalesMasaje(segmento);
            const marcadores = [...normalizarPosicional(segmento).matchAll(/\bc\s*\/\s*([ud])\b/g)]
                .map(m => `C/${m[1].toUpperCase()}`);
            return {
                concepto: "masaje", ancla_prestacion: ancla.prestacion,
                posicion_inicio: inicios[indice] + original.slice(inicios[indice], inicios[indice + 1] ?? original.length).indexOf(segmento),
                tipo: tipoMasaje(segmento), duracion_minutos: duracionMasaje(segmento),
                cantidad, hora: horas[0] || null, hora_fin: turnos ? null : horas[1] || null,
                ...(turnos ? { turnos_masaje: turnos, turnos_explicitos: true } : {}),
                simultaneo: masajesSimultaneos(segmento), profesionales,
                asignacion_profesional: null, marcadores_distribucion: [...new Set(marcadores)],
                modalidad_horario: /\bdesde\s+las?\b/.test(normalizar(segmento)) ? "desde" : /\ba\s+las?\b/.test(normalizar(segmento)) ? "a_las" : null,
                texto: segmento, texto_original: segmento, texto_fuente_completo: original,
                intencion_financiera: financiera.intencion, evidencias_financieras: financiera.evidencias
            };
        });
        const simultaneidadGlobal = masajesSimultaneos(original);
        distribuirDuracionMasaje(unidades);
        inferirTurnosMasaje(unidades, original, simultaneidadGlobal);
        const profesionalesCompartidos = profesionalesMasaje(original);
        const horasGlobales = [...new Set(unidades.map(u => u.hora).filter(Boolean))];
        const profesionalesPorUnidad = unidades.filter(u => u.ancla_prestacion && u.profesionales.length);
        const comparteProfesional = /\b(?:ambos?|ambas)\s+con\b/.test(normalizar(original)) ||
            simultaneidadGlobal && profesionalesPorUnidad.length < 2;
        for (const unidad of unidades) {
            if (simultaneidadGlobal) {
                unidad.simultaneo = true;
                if (!unidad.hora && horasGlobales.length === 1) unidad.hora = horasGlobales[0];
            }
            if (comparteProfesional && profesionalesCompartidos.length) unidad.profesionales = [...profesionalesCompartidos];
            unidad.asignacion_profesional = unidad.cantidad === 1 && unidad.profesionales.length === 1 ? unidad.profesionales[0] : null;
        }
        return unidades;
    }

    // Sólo masaje: los campos contiguos conservan su posición en UNA celda.
    // Una glosa ajena corta el bloque; nunca se agrupa por huésped o catálogo.
    function fragmentosServicioPosicionales(texto) {
        const original = String(texto || ""), partes = separarCampos(original).flatMap(x => x.split(';').map(y => y.trim()).filter(Boolean));
        let cursor = 0, finAnterior = 0;
        return partes.map(parte => {
            const inicio = original.indexOf(parte, cursor), fin = inicio + parte.length;
            const fragmento = { texto: parte, inicio, fin, separador_anterior: original.slice(finAnterior, inicio) };
            cursor = fin; finAnterior = fin;
            return fragmento;
        });
    }

    function esComplementoMasaje(texto) {
        const t = normalizar(texto);
        const resto = t
            .replace(/\b(?:descontractur\w*|descontratur\w*|relajant\w*|reljant\w*|holistic\w*|terapeut\w*)\b/g, '')
            .replace(/\b(?:30|60)\s*min(?:uto)?s?\b|\b(?:1|una|media)\s*(?:hora|hra?s?|h)\b|\bde\s+hora\b/g, '')
            .replace(/\b(?:para\s+)?el\s+\d{1,2}(?!\d|[-/.])\b/g, '')
            // Consumir el meridiano junto con los minutos antes de buscar dd.mm.
            .replace(/\b\d{1,2}(?:\s*[:.,]\s*\d{2})?\s*(?:am|pm|hra?s?|hs|h)\b/g,
                valor => horasDeServicio(valor).length ? '' : valor)
            .replace(/\b\d{1,2}[-/.]\d{1,2}(?:[-/.](?:\d{4}|\d{2}))?\b/g, '')
            .replace(/\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|lun|mar|mie|jue|vie|sab|dom)\b/g, '')
            .replace(/\b\d{1,2}(?:\s*[:.,]\s*\d{2})?\s*(?:am|pm|hra?s?|hs|h)\b|\b(?:[01]?\d|2[0-3])[:.,][0-5]\d\b/g,
                valor => horasDeServicio(valor).length ? '' : valor)
            // Sólo nombres profesionales ya reconocidos en el parser.
            .replace(/\bcon\s+(?:monica|josefina(?:\s+mellado)?|tessy)(?:\s+y\s+(?:con\s+)?(?:monica|josefina(?:\s+mellado)?|tessy))*\b/g, '')
            .replace(/\b(?:de|a|las?|el|para|y|desde)\b/g, '').replace(/[\s.,:()\-–—]/g, '');
        return Boolean(t) && !resto && (tipoMasaje(t) || duracionMasaje(t) || horasDeServicio(textoSinDuracionMasaje(t)).length || /\d|\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/.test(t));
    }

    function conflictosMasaje(unidades) {
        const distintos = campo => new Set(unidades.map(u => u[campo]).filter(v => v != null)).size > 1;
        const conflictos = [];
        for (const [campo, nombre] of [['tipo', 'tipo'], ['duracion_minutos', 'duración'], ['hora', 'hora de inicio'], ['hora_fin', 'hora de término']]) {
            if (distintos(campo)) conflictos.push(`Información contradictoria de ${nombre} del masaje.`);
        }
        const texto = normalizar(unidades.map(u => u.texto).join(' '));
        const duraciones = [...texto.matchAll(/\b(?:30|60)\s*min(?:uto)?s?\b|\b(?:1|una|media)\s*(?:hora|hra?s?|h)\b|\bde\s+hora\b/g)]
            .filter(m => !esHoraProgramada(texto, m.index)).map(m => duracionMasaje(m[0]));
        if (new Set(duraciones).size > 1 && !conflictos.some(c => c.includes('duración'))) conflictos.push('Información contradictoria de duración del masaje.');
        const textoFechas = textoSinHorasParaFecha(texto);
        const dias = [...textoFechas.matchAll(/\b(?:para\s+)?el\s+(\d{1,2})(?!\d|[-/.])\b|\b(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{4}|\d{2}))?\b/g)];
        if (new Set(dias.map(m => Number(m[1] || m[2]))).size > 1 ||
            new Set(dias.filter(m => m[3]).map(m => Number(m[3]))).size > 1 ||
            new Set(dias.filter(m => m[4]).map(m => m[4].length === 2 ? 2000 + Number(m[4]) : Number(m[4]))).size > 1) {
            conflictos.push('Información contradictoria de fecha del masaje.');
        }
        return conflictos;
    }

    function agruparMasajes(unidades, fuente, origen = null) {
        const completo = u => u.tipo && u.duracion_minutos && u.hora;
        // Una descripción completa separada de otra ya completa es una
        // prestación independiente; un tipo/fecha aislados nunca lo son.
        if (unidades.some(u => u.ancla_prestacion && completo(u))) unidades = unidades.map(u =>
            !u.ancla_prestacion && completo(u) && (/[/;\r\n]/.test(u.fragmentos_originales[0].separador_anterior) || /^\s*(?:y|e)\b/i.test(u.texto))
                ? { ...u, ancla_prestacion: true, prestacion_completa_separada: true, cantidad: 1 } : u);
        const prestaciones = unidades.filter(u => u.ancla_prestacion);
        const atributos = unidades.filter(u => !u.ancla_prestacion);
        const fragmentos = unidades.flatMap(u => u.fragmentos_originales);
        const profesionales = [...new Set(unidades.flatMap(u => u.profesionales || []))];
        const conflictos = prestaciones.length === 1 && atributos.length ? conflictosMasaje(unidades) : [];
        const unir = prestaciones.length === 1 && atributos.length > 0 && !conflictos.length &&
            !(completo(prestaciones[0]) && atributos.some(completo)) && atributos.every(u => esComplementoMasaje(u.texto));
        const grupos = unir ? [{ ...prestaciones[0],
            texto: fuente.slice(fragmentos[0].inicio, fragmentos.at(-1).fin),
            texto_original: fuente.slice(fragmentos[0].inicio, fragmentos.at(-1).fin),
            tipo: unidades.find(u => u.tipo)?.tipo ?? null,
            duracion_minutos: unidades.find(u => u.duracion_minutos)?.duracion_minutos ?? null,
            hora: unidades.find(u => u.hora)?.hora ?? null, hora_fin: unidades.find(u => u.hora_fin)?.hora_fin ?? null,
            profesionales, asignacion_profesional: prestaciones[0].cantidad === 1 && profesionales.length === 1 ? profesionales[0] : null,
            modalidad_horario: unidades.find(u => u.modalidad_horario)?.modalidad_horario ?? null,
            fragmentos_originales: fragmentos
        }] : unidades;
        return grupos.map(u => {
            const fragmentosUnidad = u.fragmentos_originales;
            const compartida = u.duracion_compartida;
            const inicioFuente = fragmentosUnidad[0].inicio - u.posicion_inicio;
            const duracion = compartida ? [{ ...compartida, inicio: inicioFuente + compartida.inicio,
                fin: inicioFuente + compartida.fin, origen }] : fragmentosUnidad.filter(f => duracionMasaje(f.texto));
            return { ...u, texto_fuente_completo: fuente,
                conflictos_masaje: [...new Set([...conflictos, ...(u.conflictos_masaje || [])])],
                grupo_masaje_v1: { agrupado: unir, origen,
                    fragmentos: fragmentosUnidad.map(f => ({ ...f, origen })),
                    evidencias: { cantidad: fragmentosUnidad.filter(f => /\b\d+\s*masajes?\b|\bx\s*\d+\b/i.test(f.texto)),
                        duracion,
                        tipo: fragmentosUnidad.filter(f => tipoMasaje(f.texto)),
                        fecha: fragmentosUnidad.filter(f => /\b(?:para\s+)?el\s+\d{1,2}\b|\b\d{1,2}[-/.]\d{1,2}\b|\b(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\b/i.test(f.texto)),
                        hora: fragmentosUnidad.filter(f => horasDeServicio(textoSinDuracionMasaje(f.texto)).length) }
                }
            };
        });
    }

    function clasificarComplementoCobro(unidad) {
        const cortesia = unidad.intencion_financiera === INTENCION_FINANCIERA.CORTESIA ||
            unidad.evidencias_financieras?.includes('cortesía explícita');
        return {
            intencion_financiera: cortesia ? INTENCION_FINANCIERA.NO_DETERMINADA : INTENCION_FINANCIERA.COBRABLE,
            evidencias_financieras: [...new Set([...(unidad.evidencias_financieras || []), 'cobro explícito'])]
        };
    }

    function parsearUnidadesMasaje(texto) {
        const fuente = String(texto || '').trim();
        const unidades = unidadesMasajeOriginales(fuente).map(u => ({ ...u,
            fragmentos_originales: [{ texto: u.texto, inicio: u.posicion_inicio, fin: u.posicion_inicio + u.texto.length,
                separador_anterior: fuente.slice(0, u.posicion_inicio).match(/\s*$/)?.[0] || '' }] }));
        return agruparMasajes(unidades, fuente);
    }

    function adjuntarComplementoServicio(entrada, fragmento, previo, fuente, opciones) {
        if (!entrada || entrada.unidad || (entrada.finFuente ?? entrada.fin) !== previo?.fin) return false;
        const t = normalizar(fragmento.texto);
        const rango = /^(?:(?:de|desde)\s+)?\d{1,2}[:.,]\d{2}(?:\s*(?:am|pm|hra?s?|hs))?\s*(?:a|hasta|[-–])\s*(?:las?\s+)?\d{1,2}[:.,]\d{2}(?:\s*(?:am|pm|hra?s?|hs))?\.?$/.test(t);
        const precio = /^\s*;\s*$/.test(fragmento.separador_anterior) &&
            t.match(/^(?:x\s+|por\s+)?(?:cobrar|pagar)\s+(?:clp\s*\$?\s*|\$\s*)(\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+|\d+)\.?$/);
        if (!rango && !precio) return false;
        const conceptos = conceptosDeServicio(entrada.parte);
        if (conceptos.length !== 1 || !['tinaja','tonel','jacuzzi','lateout'].includes(conceptos[0]) ||
            clasificarFragmentoServicio(entrada.parte, opciones).semantica !== SEMANTICA_SERVICIO.SERVICIO_REAL) return false;
        const horas = rango && conceptos[0] !== 'lateout' && !entrada.horas &&
            !horasDeServicio(entrada.parte).length ? horasDeServicio(t) : [];
        const importe = precio ? Number(precio[1].replace(/[.,]/g, '')) : null;
        if (horas.length === 2 && horas[0] < horas[1]) entrada.horas = horas;
        else if (entrada.monto == null && Number.isSafeInteger(importe) && importe > 0 &&
            !/(?:\$|\bclp\b)\s*\$?\s*\d/i.test(entrada.parte)) entrada.monto = importe;
        else return false;
        entrada.finFuente = fragmento.fin;
        entrada.textoCompleto = fuente.slice(entrada.inicio, fragmento.fin);
        return true;
    }

    function entradasServicios(texto, opciones) {
        const fuente = String(texto || ''), entradas = [], bloque = [];
        const vaciar = () => {
            if (!bloque.length) return;
            const unidades = bloque.flatMap(f => {
                const originales = unidadesMasajeOriginales(f.texto);
                const candidatas = originales.length ? originales : [{ concepto: 'masaje', texto: f.texto, texto_original: f.texto,
                    ancla_prestacion: false, cantidad: null, tipo: tipoMasaje(f.texto), duracion_minutos: duracionMasaje(f.texto),
                    hora: horasDeServicio(textoSinDuracionMasaje(f.texto))[0] || null,
                    hora_fin: horasDeServicio(textoSinDuracionMasaje(f.texto))[1] || null, posicion_inicio: 0,
                    profesionales: profesionalesMasaje(f.texto),
                    modalidad_horario: /\bdesde\s+las?\b/.test(normalizar(f.texto)) ? 'desde' : /\ba\s+las?\b/.test(normalizar(f.texto)) ? 'a_las' : null,
                    intencion_financiera: INTENCION_FINANCIERA.COBRABLE, evidencias_financieras: [] }];
                return candidatas.map(u => {
                    const inicio = f.inicio + u.posicion_inicio;
                    return { ...u, fragmento_padre: f.texto,
                        fragmentos_originales: [{ texto: u.texto, inicio, fin: inicio + u.texto.length,
                            separador_anterior: u.posicion_inicio === 0 ? f.separador_anterior : f.texto.slice(0, u.posicion_inicio).match(/\s*$/)?.[0] || '' }] };
                });
            });
            const inicio = bloque[0].inicio, fin = bloque.at(-1).fin;
            // La fuente completa pertenece a este bloque, no a otras glosas de la celda.
            for (const u of agruparMasajes(unidades, fuente, opciones.coordenadas_origen || null)) {
                u.texto_fuente_completo = u.grupo_masaje_v1.agrupado ? fuente.slice(inicio, fin) : u.fragmento_padre;
                entradas.push({ parte: u.grupo_masaje_v1.agrupado ? u.texto : u.fragmento_padre, unidad: u });
            }
            bloque.length = 0;
        };
        const fragmentos = fragmentosServicioPosicionales(fuente);
        for (const [indice, f] of fragmentos.entries()) {
            const anteriores = fragmentos.slice(0, indice), previo = anteriores.at(-1)?.texto || '';
            // Fecha aislada tras operador y datos de la reserva, ANTES de toda
            // prestación: pertenece a su registro, no al masaje que sigue.
            // Una fecha suelta de un bloque de masajes conserva su significado.
            const fechaRegistro = opciones.origen_campo === 'notas_reserva' &&
                /^\d{1,2}[-/.]\d{1,2}[-/.](?:\d{4}|\d{2})$/.test(f.texto) &&
                /^[A-Z]{2,4}$/.test(previo) && !/^(?:LUN|MAR|MIE|JUE|VIE|SAB|DOM)$/.test(previo) &&
                anteriores.some(x => /@|\b\d+\s*(?:adl|adultos?|noches?)\b/i.test(x.texto)) &&
                !anteriores.some(x => [SEMANTICA_SERVICIO.SERVICIO_REAL,SEMANTICA_SERVICIO.AMBIGUO]
                    .includes(clasificarFragmentoServicio(x.texto, opciones).semantica));
            if (fechaRegistro) {
                vaciar(); entradas.push({ parte:f.texto, inicio:f.inicio, fin:f.fin });
                continue;
            }
            if (!bloque.length && adjuntarComplementoServicio(entradas.at(-1), f, anteriores.at(-1), fuente, opciones)) continue;
            const conceptos = conceptosDeServicio(f.texto);
            if ((conceptos.length === 1 && conceptos[0] === 'masaje' && !esNotaPrecaucionMasaje(f.texto)) ||
                (!conceptos.length && esComplementoMasaje(f.texto))) bloque.push(f);
            else { vaciar(); entradas.push({ parte: f.texto, inicio: f.inicio, fin: f.fin }); }
        }
        vaciar();
        return entradas;
    }

    function ocurrenciasDeServicio(texto) {
        const t = normalizar(texto), ocurrencias = [];
        const agregar = (concepto, indice) => { if (indice >= 0) ocurrencias.push({ concepto, indice }); };
        const jacuzzi = t.search(PATRON_JACUZZI), tonel = t.search(PATRON_TONEL), tinaja = t.search(/\btinajas?\b/);
        if (jacuzzi >= 0) agregar("jacuzzi", tinaja >= 0 ? Math.min(tinaja, jacuzzi) : jacuzzi);
        if (tonel >= 0 && jacuzzi < 0) agregar("tonel", tinaja >= 0 ? Math.min(tinaja, tonel) : tonel);
        if (tinaja >= 0 && jacuzzi < 0 && tonel < 0) agregar("tinaja", tinaja);
        for (const [concepto, re] of [["lateout", /\blate[\s-]*(?:check[\s-]*)?out\b/g], ["cama_adicional", /\bcama\s*adicional\b|\bcamaadicional\b/g], ["cuna", /\bcuna\b/g]]) {
            for (const m of t.matchAll(re)) agregar(concepto, m.index);
        }
        const mencionesMasaje = [...t.matchAll(/\bmasaj(?!istas?\b)\w*\b/g)];
        const masajes = mencionesMasaje.filter((m, i) => !(i > 0 && /^masaj\w*\s+(?:por|x)\s+(?:pagar|cobrar)\b/.test(t.slice(m.index))))
            .map(m => ({ concepto: "masaje", indice: m.index }));
        const descontracturantes = [...t.matchAll(/\bdescontractur\w*\b/g)].filter(m => !masajes.some(x => x.indice < m.index && m.index - x.indice < 24));
        ocurrencias.push(...masajes, ...descontracturantes.map(m => ({ concepto: "masaje", indice: m.index })));
        return ocurrencias.sort((a, b) => a.indice - b.indice).filter((x, i, xs) => !i || x.indice !== xs[i - 1].indice || x.concepto !== xs[i - 1].concepto);
    }

    const esResumenCobroMasajesTinajas = texto => /^masajes\s+y\s+tinajas\s+(?:por|x)\s+(?:pagar|cobrar)[\s.!]*$/.test(normalizar(texto));

    function unidadesDeServicio(texto) {
        const original = String(texto || ""), ocurrencias = ocurrenciasDeServicio(original);
        if (ocurrencias.length && ocurrencias.every(x => x.concepto === "masaje")) return parsearUnidadesMasaje(original);
        return ocurrencias.map((ocurrencia, indice) => {
            const inicio = indice === 0 ? 0 : ocurrencia.indice, fin = ocurrencias[indice + 1]?.indice ?? original.length;
            const segmento = original.slice(inicio, fin).trim(), previo = original.slice(Math.max(0, ocurrencia.indice - 16), ocurrencia.indice);
            const horas = horasDeServicio(segmento);
            if (!horas.length && ocurrencia.concepto === "masaje" && indice > 0 && /simultane/.test(normalizar(original))) horas.push(...horasDeServicio(original.slice(0, ocurrencia.indice)));
            let cantidad = Number((`${previo} ${segmento}`).match(/\b(\d+)\s*(?=(?:masaj|descontractur))/i)?.[1]);
            if (!Number.isInteger(cantidad) && ocurrencia.concepto === "masaje") cantidad = Number(segmento.match(/\bc\s*\/\s*[ud]\s*x\s*(\d+)\b/i)?.[1]);
            if (!Number.isInteger(cantidad)) cantidad = 1;
            const todosMasajes = ocurrencias.every(x => x.concepto === "masaje");
            const financiera = clasificarIntencionFinanciera(todosMasajes ? original : segmento);
            return { concepto: ocurrencia.concepto, texto: segmento || original.trim(), cantidad, hora: horas[0] || null, hora_fin: horas[1] || null,
                intencion_financiera: financiera.intencion, evidencias_financieras: financiera.evidencias };
        }).filter(u => u.concepto !== "masaje" || !esResumenCobroMasajesTinajas(u.texto));
    }

    function clasificarFragmentoServicio(fragmento, contextoReserva = {}) {
        const texto = String(fragmento || "").trim(), t = normalizar(texto), conceptos = conceptosDeServicio(texto), evidencias = [];
        const base = semantica => ({ semantica, conceptos, evidencias: [...evidencias], unidadesServicio: [] });
        if (!conceptos.length) return base(SEMANTICA_SERVICIO.NO_SERVICIO);
        if (esResumenCobroMasajesTinajas(t)) {
            evidencias.push('recordatorio de cobro de servicios');
            return base(SEMANTICA_SERVICIO.NO_SERVICIO);
        }
        if (conceptos.length === 1 && conceptos[0] === 'masaje' && esNotaPrecaucionMasaje(texto)) {
            evidencias.push('precaución sobre el masaje');
            return base(SEMANTICA_SERVICIO.NO_SERVICIO);
        }
        const estadoReserva = normalizar(contextoReserva?.estado_reserva || contextoReserva?.estado || "");
        const descartado = /\b(?:no|nunca)\s+(?:confirmo|reservo|contrato|solicito|pidio|agendo|uso)\b|\bfinalmente\s+no\s+reservo\b/.test(t);
        const consulta = /\bconsultar\s+si\s+desea\b|\b(?:consulto|pregunto|averiguo|cotizo|consulta(?:ndo)?|pregunta(?:ndo)?|interesaba)\b|\bse\s+le\s+(?:explico|indico|informo)\b|\bcomo\s+(?:era|funciona|funcionaba)\b/.test(t);
        const compromiso = /\b(?:reservo|pidio|solicito|agendo|contrato|confirmo|reservada?|confirmada?)\b/.test(t.replace(/\b(?:no|nunca)\s+(?:confirmo|reservo|contrato|solicito|pidio|agendo|uso)\b/g, ""));
        if (contextoReserva?.cancelada === true || /cancelad|no_show|anulad/.test(estadoReserva) || descartado) {
            evidencias.push(contextoReserva?.cancelada === true || /cancelad|no_show|anulad/.test(estadoReserva) ? "reserva cancelada o no operativa" : "prestación descartada explícitamente");
            return base(SEMANTICA_SERVICIO.SERVICIO_DESCARTADO);
        }
        if ((consulta && !compromiso) || /\bsi\s+es\s+posible\b/.test(t)) { evidencias.push("consulta sin compromiso operativo"); return base(SEMANTICA_SERVICIO.CONSULTA_SERVICIO); }
        if (pendienteDeCoordinarOConfirmar(texto)) {
            evidencias.push("servicio pendiente de coordinación o confirmación");
            return base(SEMANTICA_SERVICIO.NO_SERVICIO);
        }
        if (contextoReserva?.origen_campo === 'notas_reserva' && /^debe\s+(?:una|1)\s+hora\s+de\s+tinaja[.!]?$/.test(t)) {
            evidencias.push('mención de una hora de tinaja sin agenda');
            return base(SEMANTICA_SERVICIO.NO_SERVICIO);
        }
        if (conceptos.length === 1 && conceptos[0] === "cama_adicional" && contextoReserva?.origen_campo !== "servicios") {
            evidencias.push("cama adicional indicada fuera de la estructura de Servicios");
            return base(SEMANTICA_SERVICIO.NO_SERVICIO);
        }
        if (conceptos.length === 1 && conceptos[0] === 'cuna' &&
            contextoReserva?.origen_campo !== 'servicios' &&
            /^(?:agregar|dejar|preparar|poner|colocar)\b/.test(t) &&
            !clasificarIntencionFinanciera(texto).evidencias.length) {
            evidencias.push('solicitud de cuna para preparar el alojamiento; nota sin cargo');
            return base(SEMANTICA_SERVICIO.NO_SERVICIO);
        }
        const mencionAislada = /^(?:cama\s*adicional|camaadicional|cuna|tinaja|(?:tinaja)?(?:jacuzzi|tonel)|masaje)$/i.test(t);
        if (mencionAislada && contextoReserva?.origen_campo !== "servicios") {
            evidencias.push("mención aislada sin intención de prestación"); return base(SEMANTICA_SERVICIO.NO_SERVICIO);
        }
        const pruebas = [
            [/\b\d+\s*(?:horas?|hra?s?|min(?:utos?)?|masaj\w*|personas?|pers\.?|pax|camas?|cunas?)\b/, "cantidad o duración"],
            [/\b[0-2]?\d\s*[:.,]\s*[0-5]\d\b|\b[0-2]?\d\s*(?:hra?s?|am|pm)\b/, "horario"],
            [/\b\d{1,2}[-/.]\d{1,2}(?:[-/.](?:\d{2}|\d{4}))?\b|\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|lun|mar|mie|jue|vie|sab|dom)\b/, "fecha o día"],
            [/\b(?:solicita(?:n|do)?|solicito|pidio|pide(?:n)?|reservo|reservada?|confirmo|confirmada?|agendo|agendar|preparar|dejar|entregar|respetar|requiere(?:n)?|contrato|usar)\b/, "acción operativa"],
            [/\bcon\s+[\p{L}][\p{L}\s.'’-]+/u, "profesional indicado"],
            [/\bco+rtesia\b|\bregalo\b/, "cortesía explícita"],
            [/\b(?:x|por)\s+(?:cobrar|pagar)\b|\bpendiente\s+(?:de\s+|por\s+)?(?:pago|pagar|cobro|cobrar)\b|\bpagad[oa]s?\b|\bcobrarle\b|(?:\$|\bclp\b)\s*\d/, "intención de cobro"],
        ];
        for (const [re, nombre] of pruebas) if (re.test(t)) evidencias.push(nombre);
        if (contextoReserva?.origen_campo === "servicios") evidencias.push("campo explícito de Servicios");
        const unidadesServicio = unidadesDeServicio(texto);
        if (conceptos.length === 1 && conceptos[0] === 'masaje' && unidadesServicio.length &&
            (unidadesServicio.every(u => !u.ancla_prestacion) || unidadesServicio.some(u => u.conflictos_masaje?.length))) {
            evidencias.push(...unidadesServicio.flatMap(u => u.conflictos_masaje || []));
            if (!unidadesServicio.some(u => u.ancla_prestacion)) evidencias.push('Atributo de masaje sin una prestación inequívoca.');
            return { ...base(SEMANTICA_SERVICIO.AMBIGUO), unidadesServicio };
        }
        if (!evidencias.length) return { ...base(SEMANTICA_SERVICIO.AMBIGUO), unidadesServicio };
        return { ...base(SEMANTICA_SERVICIO.SERVICIO_REAL), unidadesServicio };
    }

    // Contrato transitorio para consumidores antiguos: ya no decide semántica;
    // sólo proyecta la decisión canónica a su antiguo booleano.
    function evidenciaIntencionOperativaServicio(texto, origen_campo = "notas_reserva") {
        const resultado = clasificarFragmentoServicio(texto, { origen_campo });
        return { operativa: resultado.semantica === SEMANTICA_SERVICIO.SERVICIO_REAL,
            motivo: resultado.evidencias.join("; ") || "Sin evidencia de una prestación concreta.", semantica: resultado.semantica };
    }

    // El formato viaja con el mismo texto de la celda. No usar el fondo ni
    // el color de otra glosa como evidencia de cobro de este servicio.
    function rangosColorServicio(texto, formato) {
        const fragmentos = formato?.fragmentos;
        if (!Array.isArray(fragmentos) || !fragmentos.length ||
            fragmentos.some(f => typeof f?.texto !== 'string') ||
            fragmentos.map(f => f.texto).join('') !== texto) return [];
        let inicio = 0;
        return fragmentos.map(f => {
            const rango = { inicio, fin:inicio + f.texto.length, texto:f.texto, color:f.color };
            inicio = rango.fin;
            return rango;
        });
    }

    function evidenciaColorServicio(entrada, unidad, rangos, origen) {
        if (!rangos.length || !Number.isInteger(entrada.inicio) || entrada.inicio < 0 ||
            !Number.isInteger(entrada.fin) || !unidad.texto) return null;
        const relativo = entrada.parte.indexOf(unidad.texto);
        if (relativo < 0 || entrada.parte.lastIndexOf(unidad.texto) !== relativo) return null;
        const inicio = entrada.inicio + relativo, fin = inicio + unidad.texto.length;
        if (fin > entrada.fin) return null;
        let color = null;
        for (const r of rangos) {
            const a = Math.max(inicio,r.inicio), b = Math.min(fin,r.fin);
            if (a >= b || !/[\p{L}\p{N}]/u.test(r.texto.slice(a-r.inicio,b-r.inicio))) continue;
            if (!['FFFF00','FF0000'].includes(r.color) || color && color !== r.color) return null;
            color = r.color;
        }
        // Rojo identifica la cortesía de una tinaja. No extender esa regla
        // a masajes u otros servicios ni deducirla de un formato desconocido.
        if (!color || color === 'FF0000' && !['tinaja','tonel','jacuzzi'].includes(unidad.concepto)) return null;
        return { version:1, regla:color === 'FFFF00' ? 'LETRA_AMARILLA_COBRABLE' : 'LETRA_ROJA_CORTESIA', color,
            texto:unidad.texto, inicio, fin, origen:origen || null };
    }

    function servicios(texto, opciones = {}) {
        const origen_campo = opciones?.origen_campo || "servicios";
        const salida = [], rangosColor = rangosColorServicio(String(texto || ''), opciones.formato);
        for (const entrada of entradasServicios(texto, { ...opciones, origen_campo })) {
            const { parte } = entrada;
            let canon = clasificarFragmentoServicio(parte, { ...opciones, origen_campo });
            if (entrada.unidad && [SEMANTICA_SERVICIO.SERVICIO_REAL, SEMANTICA_SERVICIO.AMBIGUO].includes(canon.semantica)) {
                canon = clasificarFragmentoServicio(entrada.unidad.texto, { ...opciones, origen_campo });
                if (entrada.unidad.prestacion_completa_separada && canon.semantica === SEMANTICA_SERVICIO.AMBIGUO) canon = { ...canon,
                    semantica: SEMANTICA_SERVICIO.SERVICIO_REAL,
                    evidencias: ['Prestación completa con tipo, duración y horario, separada de otra prestación completa.'] };
                if (!entrada.unidad.ancla_prestacion || entrada.unidad.conflictos_masaje.length) canon = { ...canon,
                    semantica: SEMANTICA_SERVICIO.AMBIGUO,
                    evidencias: entrada.unidad.conflictos_masaje.length ? entrada.unidad.conflictos_masaje : ['Atributo de masaje sin una prestación inequívoca.'] };
            }
            if (!canon.conceptos.length) continue;
            const unidades = entrada.unidad ? [entrada.unidad] : canon.unidadesServicio.length ? canon.unidadesServicio : [{ concepto: canon.conceptos[0], texto: parte.trim(), cantidad: 1,
                hora: null, hora_fin: null, intencion_financiera: INTENCION_FINANCIERA.NO_DETERMINADA, evidencias_financieras: [] }];
            for (const [unidad_indice, unidadOriginal] of unidades.entries()) {
                // Complementar sólo cobro ausente de un servicio real. La letra
                // amarilla no crea servicios desde notas, no cobra cortesías
                // explícitas ni resuelve textos financieramente contradictorios.
                const cobroColor = entrada.monto == null && canon.semantica === SEMANTICA_SERVICIO.SERVICIO_REAL &&
                    unidadOriginal.intencion_financiera === INTENCION_FINANCIERA.NO_DETERMINADA &&
                    !(unidadOriginal.evidencias_financieras || []).length
                    ? evidenciaColorServicio(entrada, unidadOriginal, rangosColor, opciones.coordenadas_origen) : null;
                let unidad = cobroColor ? { ...unidadOriginal,
                    intencion_financiera:cobroColor.color === 'FFFF00' ? INTENCION_FINANCIERA.COBRABLE : INTENCION_FINANCIERA.CORTESIA,
                    evidencias_financieras:[cobroColor.color === 'FFFF00' ? 'letra amarilla del servicio en el Libro' : 'letra roja de la tinaja en el Libro'] } : unidadOriginal;
                if (entrada.horas) unidad = { ...unidad, hora: entrada.horas[0], hora_fin: entrada.horas[1] };
                if (entrada.monto != null) unidad = { ...unidad, ...clasificarComplementoCobro(unidadOriginal) };
                const intencion_cobro = ({ CORTESIA: "cortesia", COBRABLE: "cobrable", NO_DETERMINADA: "no_determinada" })[unidad.intencion_financiera];
                const pendiente = intencion_cobro === "cobrable", cortesia = intencion_cobro === "cortesia";
                const incompletoLegado = ["tinaja", "cama_adicional", "cuna"].includes(unidad.concepto) || /\b(?:x|por|sin)\s+confirmar\b|\b(?:por\s+)?coordinar\b/.test(normalizar(unidad.texto));
                const clasificacion = canon.semantica === SEMANTICA_SERVICIO.SERVICIO_REAL ? (incompletoLegado ? "servicio_por_confirmar" : "servicio_confirmado") : canon.semantica === SEMANTICA_SERVICIO.AMBIGUO ? "servicio_por_confirmar" : "nota";
                salida.push({ concepto: unidad.concepto, conceptos: canon.conceptos, texto_original: unidad.texto, fragmento_original: parte.trim(),
                    origen_campo, semantica: canon.semantica, evidencias_semanticas: canon.evidencias, unidad_servicio: unidad,
                    unidad_indice: entrada.unidad ? salida.filter(s => s.concepto === 'masaje').length : unidad_indice,
                    ...(unidad.grupo_masaje_v1 ? { grupo_masaje_v1: unidad.grupo_masaje_v1 } : {}),
                    intencion_operativa: canon.semantica === SEMANTICA_SERVICIO.SERVICIO_REAL, clasificacion, intencion_cobro, pendiente, cortesia,
                    evidencia_origen: { origen_campo, semantica: canon.semantica, evidencias_semanticas: canon.evidencias,
                        intencion_operativa: canon.semantica === SEMANTICA_SERVICIO.SERVICIO_REAL, pendiente_pago: pendiente, cortesia,
                        ...(cobroColor ? { cobro_color:cobroColor } : {}) },
                    tipo: unidad.tipo ?? null, duracion_minutos: unidad.duracion_minutos ?? null, cantidad: unidad.cantidad,
                    hora: unidad.hora, hora_fin: unidad.hora_fin, simultaneo: unidad.simultaneo === true,
                    profesionales: Array.isArray(unidad.profesionales) ? [...unidad.profesionales] : [],
                    asignacion_profesional: unidad.asignacion_profesional ?? null,
                    marcadores_distribucion: Array.isArray(unidad.marcadores_distribucion) ? [...unidad.marcadores_distribucion] : [],
                    modalidad_horario: unidad.modalidad_horario ?? null,
                    texto_fuente_completo: entrada.textoCompleto || unidad.texto_fuente_completo || parte.trim(), monto: entrada.monto ?? null });
            }
        }
        const ocurrenciasMasaje = new Set();
        for (const servicio of salida.filter(s => s.grupo_masaje_v1)) {
            const texto = normalizar(servicio.texto_original);
            if (ocurrenciasMasaje.has(texto)) servicio.grupo_masaje_v1.ocurrencia_repetida = true;
            ocurrenciasMasaje.add(texto);
        }
        return [...new Map(salida.map(servicio => [[servicio.concepto, normalizar(servicio.texto_original), servicio.hora || '', servicio.hora_fin || '',
            servicio.clasificacion, servicio.intencion_cobro, servicio.pendiente, servicio.cortesia, servicio.monto ?? '',
            servicio.grupo_masaje_v1 ? JSON.stringify(servicio.grupo_masaje_v1.fragmentos) : ''].join('|'), servicio])).values()];
    }
    function aseo(cell, fecha, cabana, origen) {
        const partes = separarCampos(cell.valor);
        const dato = regex => { const m = cell.valor.match(regex); return m && !/\?|camarero|tiempos/i.test(m[1]) ? m[1].trim() : null; };
        const horas = cell.valor.match(/\b(\d{1,2})[:.](\d{2})\s*-\s*(\d{1,2})[:.](\d{2})\b/);
        return { fecha, cabana, checkout_por: dato(/check\s*out\s+([^/\n]+)/i), camarero: partes[1] && !/camarero|\?/.test(normalizar(partes[1])) ? partes[1] : null,
            hora_inicio: horas ? `${horas[1].padStart(2, "0")}:${horas[2]}` : null, hora_fin: horas ? `${horas[3].padStart(2, "0")}:${horas[4]}` : null,
            ingreso: dato(/\bIN\s+([^/\n]+)/i), revisado_por: dato(/\bCheck\s+(?!out\b)([^/\n]+)/i), texto_original: cell.valor, origen };
    }
    // Evidencia administrativa independiente: nunca alimenta reservas ni pagos.
    function evidenciasBove(data, hoja) {
        return (data.celdas || []).flatMap(c => {
            const texto = String(c.valor || '');
            if (!/\bbove\b/i.test(texto)) return [];
            const origen = {hoja, celda: direccion(c.r,c.c), fila:c.r+1, columna:c.c+1};
            const base = {texto_original:texto, origen, tipo:'no_determinado', fuente:'libro'};
            const pendiente = /\bpend(?:iente)?\b[^/\n]{0,35}\bbove\b|\bbove\b\s*[:.-]?\s*pend(?:iente)?\b/i.test(texto);
            const numeros = [...texto.matchAll(/\bbove\b\s*(?:(?:no\s+)?afect[ao]\s*)?:?\s*(\d+(?:[.,]\d{3})*)(?![\d.,%a-z])/gi)].map(m=>m[1].replace(/[.,]/g,''));
            if (pendiente) return [{...base,numero:null,estado:'pendiente'}];
            return numeros.length ? [...new Set(numeros)].map(numero=>({...base,numero,estado:'registrado'})) : [{...base,numero:null,estado:'no_determinado'}];
        });
    }
    function fechaDeEncabezado(texto) {
        const t = normalizar(texto).replace(/^(?:lunes|martes|miercoles|mierccoles|jueves|viernes|sabado|domingo|monday|tuesday|wednesday|thursday|friday|saturday|sunday)[,.\s]+/, '').trim();
        const numerica = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
        if (numerica) return {dia:Number(numerica[1]),mes:Number(numerica[2]),anio:Number(numerica[3]),fecha:iso(numerica[3],numerica[2],numerica[1])};
        const mesesTexto = {enero:1,january:1,febrero:2,february:2,marzo:3,march:3,abril:4,april:4,mayo:5,may:5,junio:6,june:6,julio:7,july:7,agosto:8,august:8,septiembre:9,setiembre:9,september:9,octubre:10,october:10,noviembre:11,november:11,diciembre:12,december:12};
        const a=t.match(/^(\d{1,2})\s+(?:de\s+)?([a-z]+)(?:\s+(?:de\s+)?(\d{4}))?(?:\s*[,;].*)?$/),
            b=t.match(/^([a-z]+)\s+(\d{1,2})\s*,?\s*(\d{4})$/);
        if (!a && !b) return null;
        const dia=Number(a?a[1]:b[2]), mes=mesesTexto[a?a[2]:b[1]], anio=Number(a?a[3]:b[3])||null;
        if (!mes || dia<1 || dia>31) return null;
        return {dia,mes,anio,fecha:anio?iso(anio,mes,dia):null};
    }
    // Reconstruir el calendario físico antes de leer huéspedes. Una fecha textual
    // se acepta por su contenido; una referencia inferida sólo localiza una duda.
    function leerEncabezados(cells, merges, firstCab) {
        const candidatas=cells.filter(c=>c.r<firstCab && (c.fechaISO || fechaDeEncabezado(c.valor)?.fecha));
        const filas=[...new Set(candidatas.map(c=>c.r))].sort((a,b)=>candidatas.filter(c=>c.r===b).length-candidatas.filter(c=>c.r===a).length||a-b);
        if (!filas.length) return [];
        const fila=filas[0], conocidas=candidatas.filter(c=>c.r===fila).sort((a,b)=>a.c-b.c), porColumna=new Map(cells.filter(c=>c.r===fila).map(c=>[c.c,c]));
        const pasos=conocidas.slice(1).map((c,i)=>c.c-conocidas[i].c), frecuencias=new Map();
        pasos.forEach(p=>frecuencias.set(p,(frecuencias.get(p)||0)+1));
        // Los encabezados de tres columnas y su columna de aseo corroboran el paso
        // de cuatro, incluso si falta una fecha completa entre las conocidas.
        const bandas=conocidas.filter(c=>merges.some(m=>m.s.r===fila&&m.e.r===fila&&m.s.c===c.c&&m.e.c===c.c+2));
        const paso=bandas.length>=2 && pasos.every(p=>p%4===0) ? 4 : [...frecuencias].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0]?.[0]||4;
        const regular=[1,4].includes(paso)&&pasos.every(p=>p%paso===0), inicio=conocidas[0].c, fin=conocidas.at(-1).c;
        const votos=new Map();
        if (regular) for (const c of conocidas) {
            const f=c.fechaISO||fechaDeEncabezado(c.valor).fecha, base=sumarDias(f,-(c.c-inicio)/paso);
            votos.set(base,(votos.get(base)||0)+1);
        }
        const orden=[...votos].sort((a,b)=>b[1]-a[1]), base=orden[0]?.[1]>=2&&orden[0][1]>(orden[1]?.[1]||0)?orden[0][0]:null;
        const columnas=regular?Array.from({length:(fin-inicio)/paso+1},(_,i)=>inicio+i*paso):conocidas.map(c=>c.c);
        return columnas.map(c=>{
            const celda=porColumna.get(c)||{r:fila,c,valor:''}, declarada=fechaDeEncabezado(celda.valor), original=celda.fechaISO||declarada?.fecha||null;
            const referencia=base?sumarDias(base,(c-inicio)/paso):null;
            const anterior=conocidas.some(x=>x.c<c),posterior=conocidas.some(x=>x.c>c);
            const parcial=declarada&&!declarada.anio&&referencia&&anterior&&posterior&&
                Number(referencia.slice(5,7))===declarada.mes&&Number(referencia.slice(8,10))===declarada.dia;
            const fiable=!!(original&&(!referencia||original===referencia)||parcial);
            const fechaISO=fiable?(original||referencia):(referencia||original);
            const duda=!fiable?`La fecha de ${direccion(fila,c)} ${original?`dice ${original}`:'falta o no coincide con los días vecinos'}. Confirma ese encabezado del Libro.`:null;
            return {...celda,fechaISO,fuente_fecha:celda.fechaISO?'fecha_xlsx':parcial?'texto_y_dias_vecinos':original?'fecha_textual':'referencia_calendario',
                ...(duda?{duda_fecha:duda}:{}),paso};
        }).filter(c=>c.fechaISO);
    }
    function celdasReservaDia(at, fila, header, siguiente) {
        const fin=header.paso===1?header.c:siguiente?siguiente.c-2:header.c+2;
        const salida=[];
        for(let c=header.c;c<=fin;c++) {const cell=at(fila,c);if(cell?.valor?.trim())salida.push(cell);}
        return salida;
    }
    const indiciosEstadia = texto => !notaOperativa(String(texto).replace(/^\s*[-•]\s*/,'')) && /\b\d+\s*(?:adl|adultos?|huespedes?|personas?|noches?)\b|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(normalizar(texto));
    const marcaCabaña = texto => /^(?:libre|full\s*day|lista\s+para\s+la\s+venta|mantencion|mantenimiento|detalles?(?:\s+(?:de\s+)?mantencion)?|desmantelad[ao](?:\s+pero\s+pendiente\s+full)?)$/i.test(normalizar(texto));
    function normalizarHoja(data, hoja) {
        const cells = data.celdas || [], estilos = data.estilos || [], merges = data.combinaciones || [];
        const map = new Map(cells.map(c => [`${c.r}:${c.c}`, c]));
        const porFila=new Map(),porAncla=new Map();
        for(const c of cells){if(!porFila.has(c.r))porFila.set(c.r,[]);porFila.get(c.r).push(c);}
        for(const m of merges){const clave=`${m.s.r}:${m.s.c}`;if(!porAncla.has(clave))porAncla.set(clave,m);}
        const verticales=merges.filter(m=>m.e.r>m.s.r).map(m=>({merge:m,cell:map.get(`${m.s.r}:${m.s.c}`)})).filter(x=>x.cell);
        const at = (r, c) => map.get(`${r}:${c}`);
        const origen = c => ({ hoja, celda: direccion(c.r, c.c), fila: c.r + 1, columna: c.c + 1,
            merge: porAncla.get(`${c.r}:${c.c}`) || null });
        const res = { hoja, evidencias_bove:evidenciasBove(data,hoja), cancelaciones: [], cancelaciones_por_identificar: [], bloqueos: [], reservas: [], pagos: [], aseos: [], espacios: [], anotaciones: [], advertencias: [], cobertura: { geometria: false, pagos: false }, fechas: [] };
        const cabCells = cells.filter(c => /^caba(?:n|ñ)a\s*\d+$/i.test(normalizar(c.valor)));
        const marker = cells.filter(c => /pagos de arriendos de hoy/.test(normalizar(c.valor)));
        const columnaCab=Math.min(...cabCells.map(c=>c.c)),columnaCabs=cabCells.filter(c=>c.c===columnaCab).sort((a,b)=>a.r-b.r),primerGrupo=[];
        for(const c of columnaCabs) {if(primerGrupo.length&&c.r!==primerGrupo.at(-1).r+1)break;primerGrupo.push(c);}
        const financialRow = marker.length ? Math.min(...marker.map(c => c.r)) :
            columnaCabs.find(c=>c.r>(primerGrupo.at(-1)?.r??Infinity))?.r-1 || cells.reduce((max,c)=>Math.max(max,c.r),0)+1;
        const cabRows = (marker.length ? cabCells.filter(c => c.r < financialRow && c.c === columnaCab) : primerGrupo).sort((a,b)=>a.r-b.r);
        const firstCab = Math.min(...cabRows.map(c => c.r));
        const headers = leerEncabezados(cells, merges, firstCab);
        if (!headers.length || !cabRows.length || !Number.isFinite(financialRow) || !marker.length&&headers.length<2) {
            res.advertencias.push("Estructura mensual no reconocida: sólo se ofrecen coincidencias textuales con coordenadas, sin asignar reservas ni pagos.");
            res.anotaciones = cells.filter(c => c.valor?.trim()).map(c => ({ texto_original: c.valor, origen: origen(c) }));
            return res;
        }
        if (new Set(headers.map(c => c.fechaISO)).size !== headers.length || headers.some((h, i) => i && h.fechaISO <= headers[i - 1].fechaISO)) {
            res.advertencias.push("Fechas duplicadas o desordenadas: no se interpreta automáticamente esta hoja.");
            res.anotaciones=cells.filter(c=>c.valor?.trim()).map(c=>({texto_original:c.valor,origen:origen(c)}));return res;
        }
        res.fechas = headers.map(c => c.fechaISO);
        res.cobertura.geometria = headers.every(h=>!h.duda_fecha);
        res.advertencias.push(...headers.filter(h=>h.duda_fecha).map(h=>`${hoja} · ${h.duda_fecha}`));
        if (!marker.length) res.advertencias.push('Identifiqué las reservas, pero no el encabezado de pagos. No puedo afirmar que sus pagos estén completos.');
        if (data.fidelidad?.formato===false) {
            res.cobertura.geometria=false;
            res.advertencias.push(...(data.fidelidad.advertencias||[]));
        }
        res.lectura = {version:2,encabezados:headers.map(h=>({celda:direccion(h.r,h.c),fecha:h.fechaISO,fuente:h.fuente_fecha,verificada:!h.duda_fecha})),
            secciones:{reservas:{primera_fila:firstCab+1,ultima_fila:Math.max(...cabRows.map(c=>c.r))+1},pagos:{primera_fila:financialRow+1}},
            fidelidad:data.fidelidad||null};
        const columnaPrimaria = Math.min(...cabRows.map(c => c.c));
        const ultimaFilaCabana = cabRows.at(-1).r;
        const etiquetasPrimarias=cells.filter(c=>c.c===columnaPrimaria&&c.valor?.trim()).sort((a,b)=>a.r-b.r);
        const avisoCancelacion = /^(?:(?:reserva|estadia)\s+)?(?:cancelad[ao]s?|anulad[ao]s?|cancelacion)\b/;
        const diaCancelacion = c => headers.find((h,j) => c >= h.c && c < (headers[j+1]?.c ?? h.c+4));
        const vistos = new Set();
        for (const [i,label] of etiquetasPrimarias.entries()) {
            if (normalizar(label.valor) !== 'cancelaciones' || label.r <= ultimaFilaCabana || label.r >= financialRow) continue;
            const fin = Math.min(etiquetasPrimarias[i+1]?.r ?? financialRow, financialRow);
            // La fila administrativa inmediatamente anterior también se usa para anotar bajas.
            const previa = label.r-1 > ultimaFilaCabana && !at(label.r-1,columnaPrimaria)?.valor?.trim() ? label.r-1 : label.r;
            for (let fila = previa; fila < fin; fila++) for (const cell of porFila.get(fila) || []) {
                if (cell.c <= columnaPrimaria || !cell.valor?.trim() || vistos.has(cell)) continue;
                const campos = separarCampos(cell.valor);
                const esAviso = campo => avisoCancelacion.test(normalizar(campo));
                const explicita = campos.some(esAviso);
                if (fila === previa && previa < label.r && !explicita) continue;
                const sinMotivo = campos.flatMap(campo => {
                    if (!esAviso(campo)) return [campo];
                    const titularMarcado = campo.match(/^(?:(?:reserva|estad[ií]a)\s+)?(?:cancelad[ao]s?|anulad[ao]s?|cancelaci[oó]n)\s*:\s*(.+)$/i);
                    return titularMarcado ? [titularMarcado[1]] : [];
                });
                const contenido = sinMotivo.join(' // ');
                const candidatos = analizarTitular(contenido,false,false).candidatos;
                const nombre = candidatos.length === 1 ? candidatos[0].texto : null;
                if (!explicita && !nombre && campos.length < 2) continue;
                vistos.add(cell);
                const dia = diaCancelacion(cell.c);
                const vecina = at(fila,cell.c+1);
                if (fila >= label.r && campos.length === 1 && (!explicita || !nombre) && dia && diaCancelacion(cell.c+1) === dia &&
                    vecina?.valor?.includes('/')) {
                    const datosVecina = separarCampos(vecina.valor);
                    if (datosVecina.some(esAviso) || titular(datosVecina.join(' // '))) continue;
                }
                const noches = [...new Set(declaracionesNochesReserva(contenido))];
                const cabanas = [...new Set(sinMotivo.map(campo => normalizar(campo).match(/^cab(?:ana)?\s*(\d+)$/)?.[1]).filter(Boolean))];
                const avisos = [];
                if (!nombre) avisos.push(candidatos.length > 1
                    ? 'La anotación contiene más de un posible titular.'
                    : 'Falta un titular inequívoco en la anotación.');
                if (!dia || dia.duda_fecha) {
                    avisos.push('No pude comprobar la fecha de ingreso en el Libro.');
                    res.anotaciones.push({tipo:'cancelacion_fecha_dudosa',texto_original:cell.valor,origen:origen(cell),motivo_identificacion:dia?.duda_fecha || avisos.at(-1)});
                }
                if (noches.length > 1 || cabanas.length > 1) avisos.push('La anotación indica valores distintos para la cabaña o la cantidad de noches.');
                const destino = avisos.length ? res.cancelaciones_por_identificar : res.cancelaciones;
                destino.push({titular:nombre,fecha_checkin:dia && !dia.duda_fecha ? dia.fechaISO : null,
                    noches:noches.length === 1 ? noches[0] : null,
                    ...(cabanas.length === 1 ? {cabana:Number(cabanas[0])} : {}),
                    rut_documento:documentoDelLibro(contenido),
                    correo:contenido.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/)?.[0] || null,
                    telefono:contenido.match(/\+\d[\d ()-]{7,}\d/)?.[0]?.trim() || null,
                    texto_original:cell.valor,origen:origen(cell),bloque:'CANCELACIONES',origen_bloque:origen(label),
                    ...(explicita && campos.length === 1 && !nombre ? {motivo_libro:campos[0]} : {}),
                    ...(avisos.length ? {advertencias:avisos} : {})});
            }
        }
        const paymentCabs = cabCells.filter(c => c.r > financialRow && c.c===columnaPrimaria).sort((a, b) => a.r - b.r);
        for (const e of res.evidencias_bove) {
            const fila=e.origen.fila-1,columna=e.origen.columna-1;
            const hs=headers.filter(h=>columna>=h.c&&columna<=h.c+3);
            const cs=paymentCabs.filter(c=>merges.some(m=>m.s.r===c.r&&m.s.c===c.c&&fila>=m.s.r&&fila<=m.e.r));
            if(hs.length===1&&!hs[0].duda_fecha&&cs.length===1){e.fecha_bloque=hs[0].fechaISO;e.cabana_contexto=Number(cs[0].valor.match(/\d+/)[0]);}
        }
        const finalesPago=new Map();
        const finBloquePago = cab => {
            if(finalesPago.has(cab))return finalesPago.get(cab);
            const merge=porAncla.get(`${cab.r}:${cab.c}`);
            const siguiente=etiquetasPrimarias.find(c=>c.r>cab.r);
            if (merge && merge.e.c===cab.c && merge.e.r>=cab.r && (!siguiente||merge.e.r<siguiente.r)) return merge.e.r;
            const fin=siguiente && /^caba(?:n|ñ)a\s*\d+$/i.test(normalizar(siguiente.valor)) ? siguiente.r-1 : null;
            finalesPago.set(cab,fin);return fin;
        };
        const numerosCab=cabRows.map(c=>Number(c.valor.match(/\d+/)[0]));
        const bloquesPagoValidos=paymentCabs.filter(c=>c.c===columnaPrimaria&&Number.isInteger(finBloquePago(c))&&
            paymentCabs.filter(x=>Number(x.valor.match(/\d+/)[0])===Number(c.valor.match(/\d+/)[0])).length===1);
        res.cobertura.pagos = marker.length>0&&numerosCab.every(n=>bloquesPagoValidos.some(c=>Number(c.valor.match(/\d+/)[0])===n))&&paymentCabs.length===cabRows.length;
        for (const cab of cabRows) {
            const cabana = Number(cab.valor.match(/\d+/)[0]);
            const celdasFila=porFila.get(cab.r)||[];
            const celdasBloqueadas = new Set(), diasBloqueados = new Set();
            const rojo = c => {
                const fill = estilos[c?.estiloId]?.fill;
                return fill?.patternType === 'solid' && ['FF0000','C00000','CC0000','E60000'].includes(color(fill.fgColor));
            };
            const marcadorFullDay = c => /^full\s*day$/.test(normalizar(c?.valor));
            const celdasDisponibilidad=new Set([...celdasFila,...verticales.filter(x=>x.merge.s.r<=cab.r&&x.merge.e.r>=cab.r).map(x=>x.cell)]);
            for (const cell of [...celdasDisponibilidad].filter(c=>rojo(c)||marcadorFullDay(c))) {
                if (merges.some(m=>cell.r>=m.s.r && cell.r<=m.e.r && cell.c>=m.s.c && cell.c<=m.e.c && (cell.r!==m.s.r || cell.c!==m.s.c))) continue;
                const src = origen(cell), merge = src.merge;
                const fullDay = marcadorFullDay(cell);
                const paso = headers[1] ? headers[1].c - headers[0].c : 4;
                const afectados = headers.filter(d => (merge?.e.c ?? cell.c)>=d.c && cell.c<=d.c+Math.max(0,paso-2));
                if (!afectados.length) continue; // Fuera de disponibilidad: no clasificar rojo financiero ni administrativo.
                celdasBloqueadas.add(`${cell.r}:${cell.c}`);
                afectados.forEach(d=>diasBloqueados.add(d.fechaISO));
                const revision = motivo => {
                    res.advertencias.push(`${hoja} · ${src.celda}: ${fullDay?'marcador FULL DAY':'rojo'} de disponibilidad ${motivo}; requiere revisión manual.`);
                    res.anotaciones.push({texto_original:cell.valor,origen:src,cabana,advertencias:[motivo]});
                };
                const h = headers.find((d,i) => cell.c >= d.c && cell.c <= d.c + 1 && cell.c < (headers[i+1]?.c ?? d.c+4));
                if (!h || merge && (merge.e.r !== cab.r || merge.s.r !== cab.r)) { revision('con geometría parcial o entre filas'); continue; }
                const dias = headers.filter(d => d.c >= h.c && d.c <= (merge?.e.c ?? h.c));
                if (dias.some(d=>d.duda_fecha)) { revision('con fecha de encabezado sin confirmar'); continue; }
                const ultimo = headers.find(d => d.fechaISO === dias.at(-1)?.fechaISO);
                const ancho = headers[1] ? headers[1].c - headers[0].c : 4;
                if (![1,4].includes(ancho) || headers.some((d,i)=>i && d.c-headers[i-1].c!==ancho) || cabRows.filter(c=>c.r===cab.r).length!==1) { revision('con calendario o cabaña no inequívocos'); continue; }
                const completo = merge ? merge.e.c >= ultimo.c + Math.max(0,ancho-2) && merge.e.c <= ultimo.c+ancho-1 :
                    fullDay || cell.c === h.c && Array.from({length:Math.max(1,ancho-1)},(_,i)=>at(cab.r,h.c+i)).every(c=>rojo(c)&&(!c.valor?.trim()||c===cell));
                const estructuraReserva = !fullDay && /\b(?:\d+\s*(?:noches?|adl|adlt|adultos?|pax|chld|ninos?)|full\s*day)\b|@|\+\d[\d ()-]{7,}\d|\b\d{9}\b|\b\d{1,2}\.?\d{3}\.?\d{3}(?:-[\dkK]|[kK])\b|\b[a-z]{2,3}\d{5,}\b/.test(String(cell.valor || '').toLowerCase());
                if (!completo || fullDay && dias.length!==1 || estructuraReserva ||
                    celdasFila.some(c=>c!==cell&&c.c>=h.c&&c.c<=ultimo.c+Math.max(0,ancho-2)&&c.valor?.trim()) ||
                    dias.some((d,i)=>i && d.fechaISO !== sumarDias(dias[i-1].fechaISO,1))) { revision(estructuraReserva?'con datos contradictorios de reserva':'con cobertura incompleta, huecos o contenido adicional'); continue; }
                // Fin exclusivo, igual que las estadías y el bloqueo de calendario existente.
                const fechas = dias.map(d=>d.fechaISO);
                res.bloqueos.push({id:`${hoja}!${src.celda}`,cabana,fecha_inicio:h.fechaISO,fecha_fin:sumarDias(fechas.at(-1),1),
                    nota:cell.valor,hoja,origen:{...src,rango:merge?`${src.celda}:${direccion(merge.e.r,merge.e.c)}`:src.celda},
                    evidencia:{fondo:color(estilos[cell.estiloId]?.fill?.fgColor),estilo_id:cell.estiloId,geometria:'disponibilidad_completa',...(fullDay?{tipo:'marcador_full_day'}:{})}});
                celdasBloqueadas.add(`${cell.r}:${cell.c}`);fechas.forEach(d=>diasBloqueados.add(d));
            }
            for (let i = 0; i < headers.length; i++) {
                const h = headers[i], entradas = celdasReservaDia(at, cab.r, h, headers[i + 1]), cleaning = at(cab.r, h.c - 1);
                const bloqueHorizontal=c=>merges.some(m=>m.s.r===cab.r&&m.e.r===cab.r&&m.s.c===c.c&&m.e.c>c.c);
                let candidatas=entradas.filter(c=>c.c===h.c||bloqueHorizontal(c)||indiciosEstadia(c.valor));
                // Algunos bloques empiezan una columna después de LIBRE. El merge
                // horizontal delimita esa estadía; una nota suelta no tiene ese rol.
                if (candidatas.length===2&&candidatas[0].c===h.c&&marcaCabaña(candidatas[0].valor)&&bloqueHorizontal(candidatas[1])) candidatas=candidatas.slice(1);
                const cell = candidatas[0] || at(cab.r,h.c);
                if (!h.duda_fecha && cleaning?.valor && /check\s*out/i.test(cleaning.valor)) res.aseos.push(aseo(cleaning, h.fechaISO, cabana, origen(cleaning)));
                if (diasBloqueados.has(h.fechaISO) || cell && celdasBloqueadas.has(`${cell.r}:${cell.c}`)) continue;
                const auxiliares=entradas.filter(c=>!candidatas.includes(c)&&!marcaCabaña(c.valor));
                res.anotaciones.push(...auxiliares.map(c=>({tipo:'nota_cabana',texto_original:c.valor,origen:origen(c),fecha:h.fechaISO,cabana})));
                // «LIBRE | detalle de mantención» son dos celdas con roles distintos.
                // Conservar las notas en su cabaña/día, sin convertirlas en huéspedes.
                if (cell?.c===h.c && marcaCabaña(cell.valor) && !candidatas.slice(1).some(c=>indiciosEstadia(c.valor))) {
                    const notas=candidatas.slice(1),contradiccion=[...notas,...auxiliares].some(c=>/\bbloquead[ao]\b|\bno\s+vender\b/.test(normalizar(c.valor)));
                    res.espacios.push({fecha:h.fechaISO,cabana,estado:h.duda_fecha?'sin_dato':normalizar(cell.valor)==='libre'&&!contradiccion?'libre_explicito':'bloque_o_marca',
                        texto_original:cell.valor,origen:origen(cell)});
                    res.anotaciones.push(...notas.map(c=>({tipo:'nota_cabana',texto_original:c.valor,origen:origen(c),fecha:h.fechaISO,cabana})));
                    continue;
                }
                if (candidatas.length>1) {
                    for(const c of candidatas) res.anotaciones.push({tipo:'reserva_por_identificar',texto_original:c.valor,origen:origen(c),fecha:h.fechaISO,cabana,
                        fechas_ocupadas:[h.fechaISO],titulares_posibles:candidatosTitular(c.valor).map(x=>x.texto),
                        motivo_identificacion:'Hay más de un bloque con contenido en el mismo día y cabaña. Confirma cuál corresponde a la reserva.'});
                    continue;
                }
                if (!cell?.valor.trim()) {
                    const ocupado = merges.some(m => m.s.r === cab.r && m.s.c < h.c && m.e.c >= h.c && at(m.s.r, m.s.c)?.valor.trim());
                    if (!ocupado) res.espacios.push({ fecha: h.fechaISO, cabana, estado: "sin_dato", lectura:'vacia_confirmada', origen: { hoja, celda: direccion(cab.r, h.c) } });
                    continue;
                }
                const mergeCelda=merges.find(m=>m.s.r===cell.r&&m.s.c===cell.c);
                const diasCelda=headers.filter(d=>d.c>=h.c&&d.c<=(mergeCelda?.e.c??h.c));
                if (diasCelda.some(d=>d.duda_fecha)) {
                    res.anotaciones.push({tipo:'reserva_por_identificar',texto_original:cell.valor,origen:origen(cell),fecha:h.fechaISO,cabana,
                        fechas_ocupadas:diasCelda.map(d=>d.fechaISO),titulares_posibles:candidatosTitular(cell.valor).map(x=>x.texto),
                        motivo_identificacion:diasCelda.find(d=>d.duda_fecha).duda_fecha});
                    continue;
                }
                const t = normalizar(cell.valor);
                const fondo = color(estilos[cell.estiloId]?.fill?.fgColor);
                const reservaConFormato = ["B4A7D6","D9D2E9","D5A6BD","F4CCCC","EAD1DC"].includes(fondo);
                const analisisTitular = analizarTitular(cell.valor, reservaConFormato, true, {titularAlInicio:true});
                const candidatos = analisisTitular.candidatos;
                const diagnosticoTitular = { ...analisisTitular }; delete diagnosticoTitular.candidatos;
                const nombre = candidatos.length===1 ? candidatos[0].texto : null;
                if (/^(libre|full\s*day)$/.test(t) || !nombre && /mantencion|mantenimiento|bloquead/.test(t)) {
                    res.espacios.push({ fecha: h.fechaISO, cabana, estado: t === "libre" ? "libre_explicito" : "bloque_o_marca", texto_original: cell.valor, origen: origen(cell) }); continue;
                }
                if (!nombre) {
                    const ambigua=candidatos.length>1;
                    const sinTitular=indiciosEstadia(t);
                    const avisoTitular=ambigua?`${hoja} · ${direccion(cell.r,cell.c)}: varios posibles titulares; requiere revisión manual.`:null;
                    if(avisoTitular)res.advertencias.push(avisoTitular);
                    res.anotaciones.push({ texto_original: cell.valor, origen: origen(cell), fecha: h.fechaISO, cabana,lectura:'contenido_no_interpretado',
                        ...(ambigua||sinTitular?{tipo:'reserva_por_identificar',
                            titulares_posibles:candidatos.map(x=>x.texto),
                            analisis_titular:diagnosticoTitular,
                            fechas_ocupadas:headers.filter(d=>d.c>=h.c&&d.c<=(origen(cell).merge?.e.c??h.c)).map(d=>d.fechaISO),
                            ...(avisoTitular?{advertencia_hoja:avisoTitular}:{}),
                            ...(sinTitular&&!ambigua?{motivo_identificacion:'El bloque tiene datos de estadía, pero no un titular identificable. Completa el nombre en esa celda del Libro.'}:{}),
                            advertencias:[ambigua?'Varios posibles titulares; no se eligió uno arbitrariamente.':'Titular no identificado en el bloque de reserva.']}: {}) }); continue;
                }
                const src = origen(cell), merge = src.merge;
                const diasHoja = headers.filter(d => d.c >= h.c && d.c <= (merge?.e.c ?? h.c));
                const dias = diasHoja.map(d => d.fechaISO);
                const fd = /full\s*day/.test(t);
                // La duracion declarada es un campo propio de la reserva: debe
                // ocupar un fragmento completo. Conceptos financieros como
                // "cab6/1noche" no describen la duracion total de la estadia.
                const nochesTexto = declaracionNochesReserva(cell.valor);
                const extensionTexto = nochesTexto === null ? {cantidad:null,ambigua:false} : extensionNochesReserva(cell.valor);
                const nochesExtensionTexto = extensionTexto.cantidad;
                const nochesTextoEfectivas = nochesTexto === null ? null : nochesTexto + (nochesExtensionTexto ?? 0);
                const nochesGeometria = fd ? 0 : dias.length;
                const dudas = [];
                if (candidatos[0]?.titular_parcial) dudas.push("El Libro indica un solo nombre para el titular; confirmar la identidad.");
                if (data.fidelidad?.formato===false) dudas.push('No se pudo verificar el formato original del Libro. Vuelve a cargar el archivo antes de incorporar cambios.');
                const notasInterpretacion = [];
                const advertenciasInformativas = [];
                const partes = separarCampos(cell.valor);
                const fechasTexto = fechasRegistroReserva(cell.valor);
                const fechaRegistro = fechasTexto.length===1 ? fechasTexto[0] : null;
                const paso = headers[1] ? headers[1].c - headers[0].c : null;
                const calendarioRegular = Number.isInteger(paso) && paso > 0 && headers.every((d,i)=>!i||d.c-headers[i-1].c===paso);
                const diasConsecutivos = dias.every((d,i)=>!i||d===sumarDias(dias[i-1],1));
                const ultimoDia = diasHoja.at(-1);
                const contenidoContradictorio = !!merge && celdasFila.some(c=>c!==cell&&c.c>=h.c&&c.c<=merge.e.c&&c.valor?.trim());
                const mergeSeguro = !merge ? cell.r===cab.r && cell.c===h.c : calendarioRegular && merge.s.r===cab.r && merge.e.r===cab.r &&
                    merge.s.c===cell.c && cell.c>=h.c && cell.c<=h.c+Math.max(0,paso-2) &&
                    merge.e.c>=ultimoDia.c+Math.max(0,paso-2) && merge.e.c<=ultimoDia.c+paso-1 && !contenidoContradictorio;
                const geometriaInequivoca = !!dias.length && calendarioRegular && diasConsecutivos && cabRows.filter(c=>c.r===cab.r).length===1 && mergeSeguro;
                const geometriaResueltaTexto = !fd && !geometriaInequivoca && !contenidoContradictorio &&
                    cabRows.filter(c=>c.r===cab.r).length===1 && fechasTexto.length===1 && fechasTexto[0]===h.fechaISO &&
                    Number.isInteger(nochesTexto) && nochesTexto>=nochesGeometria && nochesExtensionTexto===null && !extensionTexto.ambigua;
                const fechaCheckin = geometriaResueltaTexto ? fechasTexto[0] : h.fechaISO;
                const noches = geometriaResueltaTexto ? nochesTexto : nochesGeometria;
                const fechasOcupadas = geometriaResueltaTexto
                    ? Array.from({length:nochesTexto},(_,indice)=>sumarDias(fechaCheckin,indice))
                    : dias;
                const fechaCheckout = fd ? h.fechaISO : sumarDias(fechasOcupadas.at(-1),1);
                if (geometriaResueltaTexto) advertenciasInformativas.push("La geometría del Libro es inconsistente; fechas obtenidas del texto explícito de la reserva.");
                else if (!geometriaInequivoca) dudas.push("La geometría de la reserva es incompleta o ambigua; confirmar ingreso/salida.");
                if (extensionTexto.ambigua) notasInterpretacion.push("El texto del Libro contiene más de una extensión de noches; la duración se obtiene de la geometría del calendario.");
                else if (nochesTextoEfectivas !== null && nochesTextoEfectivas !== noches) notasInterpretacion.push(`El texto del Libro indica ${nochesTextoEfectivas} ${nochesTextoEfectivas===1?'noche':'noches'}, pero la geometría abarca ${noches} ${noches===1?'noche':'noches'}.`);
                const colors = fuente(data.fidelidad?.formato === false || data.fidelidad?.texto_enriquecido === false ? {...cell,formatoVerificado:false} : cell, estilos, nombre);
                if (colors.estado === 'no_determinado') notasInterpretacion.push(...colors.motivos_estado.map(m => `Estado del Libro no determinado: ${m}`));
                const conceptosServicio = servicios(cell.valor, { origen_campo: "notas_reserva", coordenadas_origen: src, formato:colors });
                const camposIdentidad=clasificarFragmentos(cell.valor).filter(f=>!f.rol&&(['posible_titular','dato_estructurado'].includes(f.tipo)||
                    /^(?:pedir|solicitar)\s+(?:(?:rut|dni|documento|pasaporte|telefono|correo|email)\b\s*:?\s*\S|[\d+])/.test(normalizar(f.texto)))).map(f=>f.texto).join(' // ');
                const correo = camposIdentidad.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/)?.[0] || null;
                const telefono = camposIdentidad.match(/\+\d[\d ()-]{7,}\d/)?.[0]?.trim() || null;
                const documento = documentoDelLibro(camposIdentidad);
                const cantidad = re => { const m = t.match(re); return m ? Number(m[1]) : null; };
                const pendientesTexto = partes.filter(x => /\bx pagar\b|por pagar/i.test(x));
                res.reservas.push({ id: `${hoja}!${src.celda}`, hoja, cabana, titular: nombre, analisis_titular:diagnosticoTitular, fecha_checkin: fechaCheckin,
                    fecha_checkout: fechaCheckout, fechas_ocupadas: fechasOcupadas, noches, noches_texto: nochesTexto,
                    noches_extension_texto: nochesExtensionTexto, noches_extension_ambigua: extensionTexto.ambigua, noches_texto_efectivas: nochesTextoEfectivas,
                    geometria_inequivoca: geometriaInequivoca, geometria_resuelta_texto: geometriaResueltaTexto,
                    notas_interpretacion: notasInterpretacion, advertencias_informativas: advertenciasInformativas,
                    tipo_estadia: fd ? "full_day" : "alojamiento", rut_documento: normalizarDocumento(documento), correo, telefono,
                    ...(promocionReserva(cell.valor) ? {promocion:promocionReserva(cell.valor)} : {}),
                    ...leerOcupacion(cell.valor), ...preparacionAlojamiento(partes, cantidad(/\b(\d+)\s*mascota/)),
                    operador: partes.find(x => /^[A-Z]{2,4}$/.test(x)) || null, fecha_ingreso_libro: fechaRegistro,
                    estado_confirmacion: ["B4A7D6", "D9D2E9"].includes(colors.fondo) ? "confirmada_por_color" : ["D5A6BD", "F4CCCC", "EAD1DC"].includes(colors.fondo) ? "pendiente_por_color" : "no_determinado",
                    estado_operativo: colors.estado, notas_importantes: colors.notas, pagos_pendientes: [...new Set([...colors.pendientes, ...pendientesTexto])],
                    servicios: conceptosServicio.filter(x => [SEMANTICA_SERVICIO.SERVICIO_REAL, SEMANTICA_SERVICIO.AMBIGUO].includes(x.semantica)),
                    menciones_servicio: conceptosServicio.filter(x => ![SEMANTICA_SERVICIO.SERVICIO_REAL, SEMANTICA_SERVICIO.AMBIGUO].includes(x.semantica)),
                    texto_original: cell.valor, coordenadas_origen: src, formato: colors, advertencias: dudas, pagos: [], pagos_sin_asociacion: [], cobertura_pagos: false });
            }
        }
        const bloquesVentas = etiquetasPrimarias.filter(c => c.r > financialRow &&
            /^otras\s+ventas\s+no\s+asociadas\s+al\s+check[\s-]*in\s+del\s+dia$/.test(normalizar(c.valor)));
        for (const bloque of [...bloquesPagoValidos, ...bloquesVentas]) {
            const ventaSinReserva = bloquesVentas.includes(bloque);
            const cabana = ventaSinReserva ? null : Number(bloque.valor.match(/\d+/)[0]);
            const end = finBloquePago(bloque) ?? bloque.r;
            if (!marker.length) continue;
            for (let i = 0; i < headers.length; i++) {
                const h = headers[i];
                if (h.duda_fecha) continue;
                // Financial blocks are explicitly labelled and consist of date, detail, concept, amount.
                const mark = marker.find(m => m.c === h.c);
                // Algunos días conservan la banda combinada, pero borraron su título.
                // Recuperar sólo dentro de la geometría financiera conocida; nunca
                // tratar una región cualquiera o un título distinto como pagos.
                const bandaSinTitulo = !at(financialRow, h.c)?.valor?.trim() &&
                    merges.some(m => m.s.r === financialRow && m.e.r === financialRow && m.s.c === h.c && m.e.c === h.c + 3);
                if ((!mark && !bandaSinTitulo) || (headers[i + 1] && headers[i + 1].c - h.c !== 4)) continue;
                const candidatas = mark && !ventaSinReserva ? res.reservas.filter(r => r.cabana === cabana && r.fecha_checkin === h.fechaISO) : [];
                const reservaDelBloque = candidatas.length === 1 && candidatas[0].geometria_inequivoca &&
                    !candidatas[0].advertencias.length ? candidatas[0] : null;
                for (let r = bloque.r; r <= end; r++) {
                    const fechaCelda = at(r, h.c), detail = at(r, h.c + 1), concept = at(r, h.c + 2), amount = at(r, h.c + 3);
                    if (!detail?.valor.trim() && !concept?.valor.trim() && !amount?.valor.trim()) continue;
                    const text = [detail?.valor, concept?.valor].filter(Boolean).join(" // ");
                    const t = normalizar(text), c = normalizar(concept?.valor);
                    if (/^caba(?:n|ñ)a\s*\d+$/.test(t) && !fechaCelda?.valor?.trim() && !amount?.valor?.trim() && amount?.valorNumero==null) {
                        res.anotaciones.push({tipo:'etiqueta_cabana',texto_original:text,origen:origen(detail?.valor?.trim()?detail:concept)});
                        continue;
                    }
                    // Una nota de reserva reagendada sin importe no es un pago.
                    // Conservar el texto y la celda para consulta sin crear un movimiento financiero.
                    if (!amount?.valor?.trim() && amount?.valorNumero == null &&
                        /\breserva\s+(?:re[\s-]*agendada|reprogramada)\b/.test(t) &&
                        !/\b(?:transferencia|transf|webpay|efectivo|debito|credito|abono|pago|pagado|penalidad|reembolso|cobro)\b/.test(t)) {
                        const origenNota = detail || concept;
                        res.anotaciones.push({texto_original:text,origen:origen(origenNota),
                            fecha:h.fechaISO,cabana,tipo:'reprogramacion_reserva'});
                        continue;
                    }
                    const ref = re => text.match(re)?.[1]?.trim() || null;
                    const conceptoPago = interpretarConceptoPago(concept?.valor, detail?.valor);
                    const kind = /penalidad/.test(t) ? "penalidad" : conceptoPago?.tipo ||
                        ((/^(cab\s*\d|alojamiento|arriendo)/.test(c) || /^full\s*day$/.test(c)) ? "alojamiento" : servicios(concept?.valor, { origen_campo: "servicios" }).length || /masaj|lena|carbon|desayuno|\b(?:queque|pan|huevos)\b/.test(c) ? "servicio" : "otro");
                    const pending = /web\s*pay.{0,25}(?:por|x)\s*confirmar/.test(t) ? "por_confirmar" : /(?:por|x) pagar|saldo pendiente/.test(t) ? "pendiente" : "registrado_en_libro";
                    const valorOriginal = amount?.valorNumero ?? amount?.valor;
                    const money = monto(valorOriginal);
                    const reembolso = /^reembolso\b|^devolucion\b/.test(c) &&
                        String(valorOriginal ?? '').trim().match(/^-\s*\$?\s*(\d+(?:[.,]\d{3})*)$/);
                    if (!mark && (!fechaCelda?.fechaISO || !titularPago(detail?.valor) || !(money > 0) || !c)) continue;
                    if (ventaSinReserva && (!mark || !fechaCelda?.valor?.trim() || !detail?.valor?.trim() || !c || !(money > 0))) continue;
                    const cabanaConcepto = Number(c.match(/^cab\s*(\d+)\b/)?.[1]) || null;
                    const advertencias = [];
                    if (data.fidelidad?.formato===false) advertencias.push('No se pudo verificar el formato original del Libro. Vuelve a cargar el archivo antes de incorporar cambios.');
                    for(const dato of [fechaCelda,detail,concept,amount])if(dato?.errorExcel)
                        advertencias.push(`La celda ${direccion(dato.r,dato.c)} del Libro contiene ${dato.errorExcel}. Corrige ese dato antes de incorporar el pago.`);
                    if (!mark) advertencias.push('El bloque del Check-In conserva su estructura, pero falta el encabezado de pagos; requiere revisión.');
                    if (!mark && cabanaConcepto && cabanaConcepto !== cabana) advertencias.push(`El concepto del Libro indica CAB ${cabanaConcepto}, mientras la estadía y el bloque corresponden a CAB ${cabana}.`);
                    if (mark && conceptoPago && [...c.matchAll(/\bcab(?:ana)?[.\s]*(\d+)\b/g)].some(match => Number(match[1]) !== cabana))
                        advertencias.push(`La cabaña indicada en el concepto no coincide con CAB ${cabana}. Verifica el comprobante.`);
                    const fechaComprobante = fechaComprobanteDeFila(fechaCelda,
                        advertencias.length || (cabanaConcepto && cabanaConcepto !== cabana) ? null : reservaDelBloque);
                    if (fechaComprobante.fecha_comprobante_variable)
                        advertencias.push('La fecha del Libro se calcula con el día actual. Comprueba la fecha del comprobante original.');
                    const p = { fecha_bloque: h.fechaISO, ...fechaComprobante, cabana, titular: titularPago(detail?.valor),
                        monto: money, moneda: "CLP", medio_pago: /\bairbnb\s+prepaid\s+card\b/.test(t) ? "airbnb_prepaid_card" : /web\s*pay/.test(t) ? "webpay" : /transf/.test(t) ? "transferencia" : /debito/.test(t) ? "debito" : /\b(?:credito|tdc)\b/.test(t) ? "credito" : /efectivo/.test(t) ? "efectivo" : null,
                        ...(reembolso ? { monto_referencial:-Number(reembolso[1].replace(/[.,]/g,'')) } : {}),
                        ...(ventaSinReserva ? { venta_sin_reserva:true } : {}),
                        codigo_autorizacion: ref(/\bcod\.?\s*aout\.?\s*:?\s*(\d+)\b/i) ||
                            ref(/\b(?:c[oó]d(?:igo)?\.?\s*(?:de\s+)?autorizaci[oó]n|autorizaci[oó]n|cod\.?\s*aut\.?|aut\.?)\s*:?\s*([\w]*\d[\w]*)\b/i) ||
                            ref(/\bcod\.?\s*aut\.?(?:\s*:\s*|\s+)([a-z_]+)\b/i),
                        folio: ref(/folio\s*:?\s*(\d+)/i), bovtar: ref(/bovtar\s*:?\s*(?:-\s*)?(\d+)/i),
                        bove: ref(/\bbove\b\s*:?\s*([\d.,]+)/i)?.replace(/[.,]/g, "") || null,
                        bove_pendiente: /pend[^/]{0,35}bove/.test(t), manager_pendiente: /pend[^/]{0,45}manage{1,2}r/.test(t),
                        penalidad_porcentaje: /penalidad/.test(t) ? Number(t.match(/(\d+)\s*%/)?.[1]) || null : null,
                        monto_penalidad: /penalidad/.test(t) ? monto(t.match(/([\d.,]+)\s+de penalidad/)?.[1]) : null,
                        saldo_por_pagar: monto(t.match(/por pagar\s*\$\s*([\d.,]+)/)?.[1]),
                        concepto: concept?.valor || null, tipo_movimiento: conceptoPago ? kind : /early\s*(check\s*)?in/.test(c) ? 'servicio' : kind, estado_pago: pending,
                        ...(conceptoPago && kind !== 'penalidad' ? { concepto_pago: conceptoPago } : {}),
                        ...(advertencias.length ? { advertencias } : {}),
                        pago_recibido: money !== null && pending === "registrado_en_libro" && kind !== "penalidad" ? true : null,
                        evidencia_financiera: {
                            sector: "pagos", estructura_fila: "fecha_detalle_concepto_monto",
                            columnas_ocupadas: { fecha: !!fechaCelda?.valor?.trim(), detalle: !!detail?.valor?.trim(), concepto: !!concept?.valor?.trim(), monto: !!amount?.valor?.trim() },
                            colores: { detalle: color(estilos[detail?.estiloId]?.fill?.fgColor), concepto: color(estilos[concept?.estiloId]?.fill?.fgColor), monto: color(estilos[amount?.estiloId]?.fill?.fgColor) }
                        },
                        texto_original: [fechaCelda?.valor, text, amount?.valor].filter(Boolean).join(" // "), origen: { hoja, celda: `${direccion(r, h.c)}:${direccion(r, h.c + 3)}` } };
                    const transferencia = evidenciaTransferencia(p);
                    if (transferencia?.glosa_original) {
                        p.detalle_bancario = detail?.valor || null;
                        p.pagador = transferencia.pagador;
                        p.evidencia_transferencia = {version:2,operacion_bancaria:transferencia.operacion_bancaria,glosa_original:transferencia.glosa_original,
                            numero_remitente:transferencia.numero_remitente,fecha_recepcion:transferencia.fecha_recepcion};
                        if (cabanaConcepto && cabanaConcepto !== cabana && !advertencias.length)
                            p.advertencias = [`El concepto del Libro indica CAB ${cabanaConcepto}, mientras el bloque corresponde a CAB ${cabana}.`];
                    }
                    res.pagos.push(p);
                }
            }
        }
        for (const r of res.reservas) {
            const candidates = res.pagos.filter(p => p.fecha_bloque === r.fecha_checkin && p.cabana === r.cabana);
            const others = res.reservas.filter(x => x.cabana === r.cabana && x.fecha_checkin === r.fecha_checkin);
            r.cobertura_pagos = bloquesPagoValidos.some(c=>Number(c.valor.match(/\d+/)[0])===r.cabana) &&
                marker.some(m => headers.find(h => h.fechaISO === r.fecha_checkin&&!h.duda_fecha)?.c === m.c);
            for (const p of candidates) {
                const transferencia = evidenciaTransferencia(p);
                const destinoBancario = transferencia?.valida && p.tipo_movimiento === 'alojamiento';
                const reciboServicio = p.medio_pago==='webpay' ? p.codigo_autorizacion :
                    ['credito','debito'].includes(p.medio_pago) && p.folio && p.bovtar;
                const cabanaConcepto=Number(normalizar(p.concepto).match(/\bcab(?:ana)?[.\s]*(\d+)\b/)?.[1])||null;
                const varianteServicio = p.tipo_movimiento==='servicio' && p.pago_recibido===true && reciboServicio &&
                    r.cobertura_pagos && r.geometria_inequivoca && (!cabanaConcepto || cabanaConcepto===r.cabana) &&
                    p.fecha_comprobante && p.fecha_comprobante>=r.fecha_checkin && p.fecha_comprobante<=r.fecha_checkout &&
                    varianteTitular(r.titular,p.titular) &&
                    !res.reservas.some(x=>x!==r&&x.fecha_checkin===r.fecha_checkin&&mismaPersona(x.titular,p.titular));
                if (others.length === 1 && (mismaPersona(r.titular, p.titular) || destinoBancario || varianteServicio) &&
                    !r.advertencias.length && !p.advertencias?.length) r.pagos.push(p);
                else r.pagos_sin_asociacion.push(p);
            }
        }
        const lastCab = Math.max(...cabRows.map(c => c.r));
        res.anotaciones.push(...cells.filter(c => c.r > lastCab && c.r < financialRow && c.valor?.trim()).map(c => ({ texto_original: c.valor, origen: origen(c) })));
        for (const reserva of res.reservas) {
            const cancelaciones = res.cancelaciones.filter(c => reservaYCancelacionCoinciden(reserva, c));
            if (cancelaciones.length) reserva.cancelaciones_contradictorias = cancelaciones.map(c => ({...c.origen,
                texto_original:c.texto_original}));
        }
        distinguirReparto(res.reservas);
        return res;
    }
    // Trabajar con toda la hoja, antes de que la ventana de la burbuja o un
    // filtro de cabaña deje fuera al resto de las estadías. Nunca unir reservas.
    function soloTotal(r) {
        return r?.tipo_estadia==='alojamiento' && !r.ocupacion_contradictoria &&
            r.adultos==null && r.ninos==null && Number.isInteger(r.huespedes_total) &&
            r.huespedes_total>0 && r.huespedes_total<=32767;
    }
    function totalPersonas(r) {
        if (!r) return null;
        if (Number.isInteger(r.huespedes_total) && r.huespedes_total>0) return r.huespedes_total;
        return Number.isInteger(r.adultos) && r.adultos>0 ? r.adultos+(r.ninos??0) : null;
    }
    function distinguirReparto(reservas) {
        const bloques = new Map();
        for (const r of reservas) {
            if (r.tipo_estadia !== 'alojamiento' || !r.titular || !r.fecha_checkin || !r.fecha_checkout) continue;
            const clave = JSON.stringify([normalizar(r.titular), r.fecha_checkin, r.fecha_checkout]);
            if (!bloques.has(clave)) bloques.set(clave, []);
            bloques.get(clave).push(r);
        }
        for (const filas of bloques.values()) {
            const cabanas = [...new Set(filas.map(r => Number(r.cabana)))].sort((a,b)=>a-b);
            if (filas.length < 2 || cabanas.length !== filas.length || cabanas.some(n=>!n)) continue;
            const contactos = ['rut_documento','correo','telefono'].map(k => filas.map(r =>
                k==='telefono' ? String(r[k]||'').replace(/\D/g,'') : normalizar(r[k])));
            if (contactos.some(xs=>new Set(xs.filter(Boolean)).size>1) ||
                !contactos.some(xs=>xs.every(Boolean))) continue;
            const primero = filas[0];
            // El máximo individual del catálogo es cinco. Dos cabañas con
            // «2 PAX» cada una no son evidencia de un total compartido de dos.
            const implicito = primero.huespedes_total > 5 && filas.every(r =>
                !r.huespedes_grupo && r.huespedes_total===primero.huespedes_total &&
                r.adultos===primero.adultos && r.ninos===primero.ninos && !r.ocupacion_contradictoria);
            const explicito = filas.every(r=>r.huespedes_grupo>0);
            if (!implicito && !explicito) continue;
            const total = implicito ? primero.huespedes_total : primero.huespedes_grupo;
            const locales = filas.reduce((s,r)=>s+(r.huespedes_total||0),0);
            const conflicto = explicito && (filas.some(r=>r.huespedes_grupo!==total) ||
                locales>total || (filas.every(r=>r.huespedes_total>0) && locales!==total));
            const clave = JSON.stringify(filas.map(r=>r.id).sort());
            for (const r of filas) {
                r.reparto_grupo = { clave, cabanas, implicito, conflicto };
                if (implicito) {
                    r.huespedes_grupo = total;
                    r.adultos_grupo = r.adultos;
                    r.ninos_grupo = r.ninos;
                    r.huespedes_total = r.adultos = r.ninos = null;
                }
                if (conflicto) r.ocupacion_contradictoria = true;
            }
        }
    }
    function asociar(reserva, candidatas) {
        const scores = candidatas.map(s => {
            const nombre = mismaPersona(reserva.titular, s.titular);
            const docA = documentoCanon(reserva.rut_documento, reserva.tipo_documento), docB = documentoCanon(s.rut_documento, s.tipo_documento);
            const doc = Boolean(docA && docA === docB);
            const correo = reserva.correo && s.correo && normalizar(reserva.correo) === normalizar(s.correo);
            const telefono = reserva.telefono && s.telefono && digitos(reserva.telefono) === digitos(s.telefono);
            const fechas = /^\d{4}-\d{2}-\d{2}$/.test(reserva.fecha_checkin || '') && /^\d{4}-\d{2}-\d{2}$/.test(reserva.fecha_checkout || '') &&
                reserva.fecha_checkin === s.fecha_checkin && reserva.fecha_checkout === s.fecha_checkout;
            const cab = Number(reserva.cabana)>0 && Number(reserva.cabana) === Number(s.cabana);
            const fuerte = !!doc || (!!correo && !!telefono);
            const conflictoDocumento = reserva.rut_documento && s.rut_documento && !doc;
            // La identidad de una persona no identifica una estadía: exigir el
            // mismo rango y CAB incluso cuando coincide su documento/contacto.
            return { s, segura: !conflictoDocumento && !reserva.advertencias?.length && fechas && cab && (nombre || doc), posible: nombre || fuerte || (fechas && cab) };
        });
        const seguros = scores.filter(x => x.segura);
        return seguros.length === 1 ? { estado: "asociada", sistema: seguros[0].s } : { estado: scores.some(x => x.posible) ? "ambigua" : "sin_coincidencia", candidatos: scores.filter(x => x.posible).map(x => x.s.id) };
    }
    // Version comparison is pure. Coordinates are provenance, never identity.
    const canonIdVersion = v => normalizar(v).replace(/[^a-z0-9]/g, "");
    const senalesVersion = r => [documentoCanon(r.rut_documento, r.tipo_documento), normalizar(r.correo), digitos(r.telefono)];
    const fechasVersion = (a, b) => a.fecha_checkin === b.fecha_checkin && a.fecha_checkout === b.fecha_checkout && a.tipo_estadia === b.tipo_estadia;
    function identidadVersion(a, b) {
        const x = senalesVersion(a), y = senalesVersion(b);
        return { nombre: mismaPersona(a.titular, b.titular),
            documentoConflictivo: !!(x[0] && y[0] && x[0] !== y[0]),
            conflicto: x.some((v, i) => v && y[i] && v !== y[i]),
            fuerte: x.some((v, i) => v && v === y[i] && (i !== 2 || v.length >= 9)) };
    }
    function componentesVersion(items, relacionados) {
        const pendientes = new Set(items), grupos = [];
        while (pendientes.size) {
            const cola = [pendientes.values().next().value]; pendientes.delete(cola[0]);
            for (let i = 0; i < cola.length; i++) for (const r of pendientes) {
                if (relacionados(cola[i], r)) { pendientes.delete(r); cola.push(r); }
            }
            grupos.push(cola);
        }
        return grupos;
    }
    function agruparVersion(reservas) {
        const compatibles = (a, b) => {
            const i = identidadVersion(a, b), docA = senalesVersion(a)[0], docB = senalesVersion(b)[0];
            return i.nombre && fechasVersion(a, b) && !i.documentoConflictivo && (!i.conflicto || (docA && docA === docB));
        };
        return componentesVersion((reservas || []).map(releerFicha), compatibles).map(filas => {
            const cabanas = [...new Set(filas.map(r => Number(r.cabana)))].sort((a, b) => a - b);
            const revision = cabanas.length !== filas.length || filas.some(r => !r.titular || !r.fecha_checkin || !r.fecha_checkout || !Number(r.cabana) || r.advertencias?.length) ||
                filas.some(a => filas.some(b => !compatibles(a, b)));
            return { ...filas[0], filas, cabanas, revision,
                pagos: filas.flatMap(r => r.pagos || []), pagos_sin_asociacion: filas.flatMap(r => r.pagos_sin_asociacion || []),
                cobertura_pagos: filas.every(r => r.cobertura_pagos === true),
                origenes: filas.map(r => r.coordenadas_origen).filter(Boolean) };
        });
    }
    function idsPagoVersion(p) {
        const ids = [];
        if (canonIdVersion(p.codigo_autorizacion)) ids.push('aut:' + canonIdVersion(p.codigo_autorizacion));
        if (canonIdVersion(p.folio) && canonIdVersion(p.bovtar)) ids.push('folio:' + canonIdVersion(p.folio) + ':' + canonIdVersion(p.bovtar));
        return ids;
    }
    const pagoVersion = p => JSON.stringify([p.monto ?? null, p.moneda || 'CLP', normalizar(p.concepto), p.tipo_movimiento || null,
        p.estado_pago || null, p.medio_pago || null, p.fecha_comprobante || null, !!p.bove_pendiente, !!p.manager_pendiente,
        p.saldo_por_pagar ?? null, p.monto_penalidad ?? null, p.penalidad_porcentaje ?? null, idsPagoVersion(p),
        normalizar(p.texto_original), canonIdVersion(p.folio), canonIdVersion(p.bovtar)]);
    function compararPagosVersion(a, b, idsConflictivos) {
        // Candidate movements remain read-only: strong identity can verify them
        // across books, but never changes their association for incorporation.
        const pool = g => [...new Set([...g.pagos, ...g.pagos_sin_asociacion])];
        const diferencias = [], resueltos = new Set(), todos = [...pool(a).map(p => ({ p, lado: 0 })), ...pool(b).map(p => ({ p, lado: 1 }))].filter(x => idsPagoVersion(x.p).length);
        const componentes = componentesVersion(todos, (x, y) => idsPagoVersion(x.p).some(id => idsPagoVersion(y.p).includes(id)));
        for (const grupo of componentes) {
            const movimientos = new Set(grupo.map(x => x.lado + ':' + pagoVersion(x.p))).size;
            const prev = grupo.filter(x => x.lado === 0), next = grupo.filter(x => x.lado === 1);
            const p = (next[0] || prev[0]).p;
            const ids = idsPagoVersion(p);
            const conflicto = grupo.some(x => idsPagoVersion(x.p).some(id => idsConflictivos.has(id))) ||
                [prev, next].some(xs => new Set(xs.map(x => pagoVersion(x.p))).size > 1);
            if (!ids.length || conflicto) {
                diferencias.push({ campo: 'pagos', tipo: 'pago_revision', movimientos, detalle: 'No se puede asociar de forma inequívoca entre versiones: identificador compartido o conflictivo.', pago: p });
            } else if (prev.length && next.length) {
                const anterior = prev[0].p, actual = next[0].p;
                const id = idsPagoVersion(anterior).find(id => idsPagoVersion(actual).includes(id));
                if (!id) {
                    diferencias.push({ campo: 'pagos', tipo: 'pago_revision', movimientos, detalle: 'Los identificadores no permiten una coincidencia directa única.', pago: p });
                    continue;
                }
                grupo.forEach(x => resueltos.add(x.p));
                const verificacion = 'Verificado por ' + ({ aut: 'CodAut', folio: 'Folio+BOVTAR' })[id.split(':')[0]];
                const campos = ['monto', 'moneda', 'concepto', 'tipo_movimiento', 'medio_pago', 'estado_pago', 'fecha_comprobante',
                    'bove_pendiente', 'manager_pendiente', 'saldo_por_pagar', 'monto_penalidad', 'penalidad_porcentaje',
                    'codigo_autorizacion', 'folio', 'bovtar'];
                const valor = (p, k) => ['codigo_autorizacion', 'folio', 'bovtar'].includes(k) ? canonIdVersion(p[k]) :
                    k === 'moneda' ? normalizar(p[k] || 'CLP') : k.endsWith('_pendiente') ? !!p[k] : normalizar(p[k]);
                const campos_cambiados = campos.filter(k => valor(anterior, k) !== valor(actual, k));
                const completo = [anterior, actual].every(p => Number.isFinite(p.monto) && normalizar(p.concepto));
                const referencias = id.startsWith('folio:') ? `Folio ${actual.folio} · BOVTAR ${actual.bovtar}` : `CodAut ${actual.codigo_autorizacion}`;
                diferencias.push({ campo: 'pagos', tipo: campos_cambiados.length ? 'pago_modificado' : completo ? 'pago_sin_cambios' : 'pago_revision',
                    detalle: campos_cambiados.length ? 'Pago identificado, pero cambió ' + campos_cambiados.join(', ') : completo ?
                        `Pago verificado sin cambios · ${actual.moneda && actual.moneda !== 'CLP' ? actual.moneda + ' ' : '$'}${actual.monto.toLocaleString('es-CL')} · ${referencias}` :
                        'Pago identificado; falta monto o concepto para verificar si cambió.',
                    verificacion, confianza: 'alta', campos_cambiados, anterior, actual, pago: actual });
            } else if (!a.cobertura_pagos || !b.cobertura_pagos || a.pagos_sin_asociacion.length || b.pagos_sin_asociacion.length) {
                diferencias.push({ campo: 'pagos', tipo: 'pago_revision', detalle: 'La cobertura o asociación de pagos es incompleta; requiere revisión.', pago: p });
            } else diferencias.push({ campo: 'pagos', tipo: next.length ? 'pago_agregado' : 'pago_eliminado', pago: p });
        }
        // Weak payments never compete with strong identifiers. Match only inside the
        // same holder, stay and check-in block; coordinates are not matching evidence.
        const debilesA = a.pagos.filter(p => !idsPagoVersion(p).length), debilesB = b.pagos.filter(p => !idsPagoVersion(p).length);
        const contexto = (p, q) => fechasVersion(a, b) && mismaPersona(a.titular, b.titular) &&
            mismaPersona(p.titular, a.titular) && mismaPersona(q.titular, b.titular) &&
            !!p.fecha_bloque && p.fecha_bloque === q.fecha_bloque && p.fecha_bloque === a.fecha_checkin &&
            !!Number(p.cabana) && Number(p.cabana) === Number(q.cabana);
        const mejor = (p, pool) => {
            const candidatos = pool.filter(q => contexto(p, q));
            const exactos = candidatos.filter(q => pagoVersion(p) === pagoVersion(q));
            const mejores = exactos.length ? exactos : candidatos;
            return mejores.length === 1 ? mejores[0] : null;
        };
        const usados = new Set();
        for (const p of debilesA) {
            const q = mejor(p, debilesB);
            if (!q || mejor(q, debilesA) !== p) {
                diferencias.push({ campo: 'pagos', tipo: 'pago_revision', detalle: 'No se puede asociar de forma inequívoca entre versiones', verificacion: 'Coincidencia débil', lado: 0, pago: p });
                continue;
            }
            usados.add(q);
            const completo = [p, q].every(x => Number.isFinite(x.monto) && x.moneda && x.concepto && x.tipo_movimiento && normalizar(x.texto_original));
            const igual = pagoVersion(p) === pagoVersion(q);
            diferencias.push({ campo: 'pagos', tipo: igual && completo ? 'sin_cambios_aparentes' : igual ? 'pago_revision' : 'pago_modificado',
                detalle: igual && completo ? 'Sin cambios aparentes en el pago' : igual ? 'No se puede asociar de forma inequívoca entre versiones' : 'Pago modificado.',
                nota: igual && completo ? 'Identificación débil: no posee CodAut ni Folio+BOVTAR para validación inequívoca.' : undefined,
                verificacion: 'Coincidencia débil', anterior: p, actual: q, pago: q });
        }
        for (const p of debilesB.filter(p => !usados.has(p))) diferencias.push({ campo: 'pagos', tipo: 'pago_revision',
            detalle: 'No se puede asociar de forma inequívoca entre versiones', verificacion: 'Coincidencia débil', lado: 1, pago: p });
        for (const [lado, g] of [[0, a], [1, b]]) for (const p of g.pagos_sin_asociacion.filter(p => !resueltos.has(p) && !idsPagoVersion(p).length)) {
            diferencias.push({ campo: 'pagos', tipo: 'pago_revision', detalle: 'Movimiento sin asociación inequívoca con la reserva.', verificacion: 'Coincidencia débil', lado, pago: p });
        }
        if (!a.cobertura_pagos || !b.cobertura_pagos) {
            diferencias.push({ campo: 'pagos', tipo: 'pago_revision', cobertura: true, detalle: 'La lectura de pagos está incompleta en una de las versiones; revisar la cobertura.' });
        }
        return diferencias;
    }
    function resumenPagosVersion(resultados) {
        const pagos = resultados.filter(d => d.campo === 'pagos');
        const verificados = pagos.filter(d => d.tipo === 'pago_sin_cambios').length;
        const modificados = pagos.filter(d => d.tipo === 'pago_modificado' && d.confianza === 'alta').length;
        const debiles = pagos.filter(d => d.verificacion === 'Coincidencia débil' && d.anterior && d.actual && d.tipo !== 'pago_revision').length;
        const revision = pagos.filter(d => d.tipo === 'pago_revision' && !d.cobertura);
        // Unmatched observations on each side are counted separately: no implied pairing.
        const pendientes = revision.length;
        const partes = [];
        if (verificados) partes.push(`${verificados} ${verificados === 1 ? 'pago verificado' : 'pagos verificados'} sin cambios`);
        if (modificados) partes.push(`${modificados} ${modificados === 1 ? 'pago identificado' : 'pagos identificados'} con cambios`);
        if (debiles) partes.push(`${debiles} ${debiles === 1 ? 'coincidencia débil' : 'coincidencias débiles'}`);
        if (pendientes) partes.push(`${pendientes} ${pendientes === 1 ? 'requiere' : 'requieren'} revisión`);
        if (pagos.some(d => d.cobertura)) partes.push('cobertura de lectura incompleta');
        const asociados = pagos.some(d => d.anterior && d.actual);
        if (!asociados && pagos.some(d => d.pago)) {
            const movimientos = pagos.filter(d => d.pago).reduce((n, d) => n + (d.movimientos || 1), 0);
            return `Haku encontró ${movimientos} movimientos de pago, pero no pudo emparejarlos de forma inequívoca entre ambas versiones.`;
        }
        return partes.join(' · ');
    }
    function diferenciasVersion(a, b, idsConflictivos) {
        const dif = [];
        for (const cab of b.cabanas.filter(c => !a.cabanas.includes(c))) dif.push({ campo: 'cabanas', tipo: 'cabana_agregada', cabana: cab });
        for (const cab of a.cabanas.filter(c => !b.cabanas.includes(c))) dif.push({ campo: 'cabanas', tipo: 'cabana_eliminada', cabana: cab });
        const canon = (k, v) => k === 'rut_documento' ? documentoCanon(v) : k === 'telefono' ? digitos(v) :
            Array.isArray(v) ? [...new Set(v.map(x => typeof x === 'object' ? JSON.stringify(x) : normalizar(x)))].sort() : typeof v === 'string' ? normalizar(v) : v ?? null;
        for (const campo of ['fecha_checkin', 'fecha_checkout', 'tipo_estadia', 'rut_documento', 'correo', 'telefono', 'adultos', 'ninos', 'mascotas',
            'estado_confirmacion', 'estado_operativo', 'notas_importantes', 'pagos_pendientes', 'servicios', 'operador', 'fecha_ingreso_libro']) {
            const pares = a.cabanas.filter(c => b.cabanas.includes(c)).map(c => [a.filas.find(r => Number(r.cabana) === c), b.filas.find(r => Number(r.cabana) === c)]);
            // If all cabins changed, compare the distinct values without inventing a row pairing.
            if (!pares.length) {
                const valores = g => [...new Set(g.filas.map(r => JSON.stringify(canon(campo, r[campo]))))].sort();
                if (JSON.stringify(valores(a)) !== JSON.stringify(valores(b))) dif.push({ campo, anterior: a.filas.map(r => r[campo]), actual: b.filas.map(r => r[campo]) });
            } else for (const [x, y] of pares) if (JSON.stringify(canon(campo, x[campo])) !== JSON.stringify(canon(campo, y[campo]))) {
                const existente = dif.find(d => d.campo === campo && JSON.stringify(d.anterior) === JSON.stringify(x[campo]) && JSON.stringify(d.actual) === JSON.stringify(y[campo]));
                if (!existente) dif.push({ campo, anterior: x[campo], actual: y[campo], cabana: x.cabana });
            }
        }
        // Text may contain an unparsed note even when another structured field also changes.
        {
            const comunes = a.cabanas.filter(c => b.cabanas.includes(c));
            for (const cab of comunes) {
                const x = a.filas.find(r => Number(r.cabana) === cab), y = b.filas.find(r => Number(r.cabana) === cab);
                if (normalizar(x.texto_original) !== normalizar(y.texto_original)) dif.push({ campo: 'notas', anterior: x.texto_original, actual: y.texto_original, cabana: cab,
                    detalle: 'Cambió el texto de la reserva; revisa las notas anteriores y actuales.' });
            }
        }
        return dif.concat(compararPagosVersion(a, b, idsConflictivos));
    }
    function compararVersiones(anterior, actual) {
        if (!anterior?.cobertura?.geometria || !actual?.cobertura?.geometria) return [{ tipo: 'no_comparable', detalle: 'No se reconoció la geometría en ambas versiones.' }];
        const prev = agruparVersion(anterior.reservas), next = agruparVersion(actual.reservas), cambios = [];
        const idsConflictivos = new Set();
        for (const grupos of [prev, next]) {
            const dueños = new Map();
            for (const g of grupos) for (const p of [...g.pagos, ...g.pagos_sin_asociacion]) for (const id of idsPagoVersion(p)) {
                if (dueños.has(id) && dueños.get(id) !== g) idsConflictivos.add(id);
                dueños.set(id, g);
            }
        }
        const pendientesA = new Set(prev), pendientesB = new Set(next);
        const relacion = (a, b) => a.filas.some(x => b.filas.some(y => { const i = identidadVersion(x, y); return i.nombre || i.fuerte; }));
        const puntaje = (a, b) => {
            if (a.revision || b.revision) return 0;
            const pares = a.filas.flatMap(x => b.filas.map(y => identidadVersion(x, y)));
            if (pares.some(i => i.documentoConflictivo)) return 0;
            const fuerte = pares.some(i => i.fuerte), nombre = pares.every(i => i.nombre);
            const fechas = fechasVersion(a, b), cab = a.cabanas.some(c => b.cabanas.includes(c));
            if (!nombre && !fuerte) return 0;
            if (!fuerte && pares.some(i => i.conflicto) && !(fechas && cab && pares.every(i => !i.documentoConflictivo) &&
                // A single contact change is a modification; two conflicting contacts are identity uncertainty.
                a.filas.every(x => b.filas.every(y => senalesVersion(x).filter((v, i) => v && senalesVersion(y)[i] && v !== senalesVersion(y)[i]).length <= 1)))) return 0;
            return fuerte ? 10 + Number(fechas) * 2 + Number(cab) : nombre && (fechas || cab) ? 1 + Number(fechas) * 2 + Number(cab) : 0;
        };
        // Mutual unique best matches, resolved in rounds: no greedy row consumption.
        const mejor = (r, pool, reverse) => {
            const scores = [...pool].map(x => ({ x, n: reverse ? puntaje(x, r) : puntaje(r, x) }));
            const max = Math.max(0, ...scores.map(x => x.n)), best = scores.filter(x => x.n === max && max > 0);
            return best.length === 1 ? best[0].x : null;
        };
        let progreso;
        do {
            progreso = false;
            const pares = [...pendientesA].map(a => [a, mejor(a, pendientesB, false)]).filter(([a, b]) => b && mejor(b, pendientesA, true) === a);
            for (const [a, b] of pares) {
                pendientesA.delete(a); pendientesB.delete(b); progreso = true;
                const resultados = diferenciasVersion(a, b, idsConflictivos);
                const sinCambios = d => ['sin_cambios_aparentes', 'pago_sin_cambios'].includes(d.tipo);
                const pagos_sin_cambios = resultados.filter(sinCambios);
                const diferencias = resultados.filter(d => !sinCambios(d));
                const revision = diferencias.some(d => d.tipo === 'pago_revision');
                cambios.push({ tipo: revision ? 'requiere_revision' : diferencias.length ? 'modificada' : 'sin_cambios', anterior: a, actual: b, diferencias, pagos_sin_cambios, resumen_pagos: resumenPagosVersion(resultados), campos: [...new Set(diferencias.map(d => d.campo))] });
            }
        } while (progreso);
        const pendientes = [...pendientesA].map(r => ({ r, lado: 'anterior' })).concat([...pendientesB].map(r => ({ r, lado: 'actual' })));
        // One review case retains both sides without pretending they were matched.
        for (const componente of componentesVersion(pendientes, (x, y) => x.lado !== y.lado && relacion(x.r, y.r))) {
            const a = componente.find(x => x.lado === 'anterior')?.r, b = componente.find(x => x.lado === 'actual')?.r;
            const candidatos = [...new Set(componente.flatMap(x => (x.lado === 'anterior' ? next : prev).filter(y => relacion(x.r, y))))];
            const revision = componente.some(x => x.r.revision) || candidatos.length > 0;
            cambios.push({ tipo: revision ? 'requiere_revision' : a ? 'ya_no_aparece' : 'nueva', anterior: a, actual: b,
                candidatos, detalle: revision ? 'La identidad no permite una asociación única y segura. Revisa las reservas candidatas.' : undefined, diferencias: [] });
        }
        return cambios;
    }
    function mapearConceptoServicio(servicio) {
        const t = normalizar(servicio?.texto_original), concepto = servicio?.concepto;
        // El concepto ya segmentado manda. Un texto antiguo podía mencionar Jacuzzi y
        // Late Check-out juntos; inferir por el texto antes que por el concepto mezcló
        // el código de la tinaja con la fecha/hora del checkout.
        if (concepto === "lateout") return { codigo: "lateCheckout", nombre: "Late Check-out", requiereHorario: true, requierePersonas: false, permiteCortesia: false };
        if (concepto === "jacuzzi") return { codigo: "tinajaJacuzzi", nombre: "Tinaja Jacuzzi", requiereHorario: true, requierePersonas: true, permiteCortesia: true };
        if (concepto === "tonel") return { codigo: "tinajaTonel", nombre: "Tinaja Tonel de Madera", requiereHorario: true, requierePersonas: true, permiteCortesia: true };
        if (PATRON_JACUZZI.test(t)) return { codigo: "tinajaJacuzzi", nombre: "Tinaja Jacuzzi", requiereHorario: true, requierePersonas: true, permiteCortesia: true };
        if (PATRON_TONEL.test(t)) return { codigo: "tinajaTonel", nombre: "Tinaja Tonel de Madera", requiereHorario: true, requierePersonas: true, permiteCortesia: true };
        if (concepto === "masaje") {
            const tipoFuente = servicio?.tipo ?? servicio?.unidad_servicio?.tipo ?? null;
            const tipoNormalizado = normalizar(tipoFuente);
            const tipo = /^(?:relajant\w*|reljant\w*|holistic\w*)$/.test(tipoNormalizado) ? "terapeutico" : tipoFuente;
            const minutos = servicio?.duracion_minutos ?? servicio?.unidad_servicio?.duracion_minutos ?? null;
            const base = { requiereHorario: true, requierePersonas: false, permiteCortesia: false, tipo, duracion_minutos: minutos };
            const motivos = [];
            if (!tipo) motivos.push("Falta tipo de masaje.");
            if (!Number.isInteger(minutos)) motivos.push("Falta duración del masaje.");
            else if (![30, 60].includes(minutos)) motivos.push(`La duración de ${minutos} min no tiene una equivalencia definida en el catálogo actual.`);
            if (motivos.length) return { ...base, motivos, motivo: motivos[0] };
            if (tipo === "descontracturante") return { ...base, codigo: `masajeDescontracturante${minutos}`, nombre: `Masaje Descontracturante ${minutos} min` };
            if (tipo === "terapeutico") return { ...base, codigo: `masajeTerapeutico${minutos}`, nombre: `Masaje Terapéutico ${minutos} min` };
            return { ...base, motivos: ["El tipo de masaje no tiene una equivalencia definida en el catálogo actual."], motivo: "El tipo de masaje no tiene una equivalencia definida en el catálogo actual." };
        }
        return { motivo: "No hay una equivalencia segura con el catálogo de servicios de Proyecto H." };
    }
    function referenciaServicioLibro(servicio,reserva){
        const mapa=mapearConceptoServicio(servicio),codigo=mapa.codigo;
        const hora=codigo==='lateCheckout'?(servicio.hora_fin||servicio.hora):servicio.hora;
        const propios=textoSinHorasParaFecha(servicio.texto_original);
        const fuente=textoSinHorasParaFecha(servicio.texto_fuente_completo||'');
        function fechas(texto){
            const encontradas=[],y=Number(reserva.fecha_checkin?.slice(0,4));
            let marcas=false;
            const resto=texto.replace(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})\b/g,(_,d,m,a)=>{
                marcas=true;encontradas.push(iso(a.length===2?2000+Number(a):Number(a),m,d));return ' ';});
            for(const m of resto.matchAll(/\b(\d{1,2})[-/.](\d{1,2})(?![-/.]\d)\b/g)){
                marcas=true;encontradas.push(iso(y,m[2],m[1]));
            }
            const sinMeses=resto.replace(/\b(\d{1,2})\s*(?:de\s+)?(ene(?:ro)?|feb(?:rero)?|mar(?:zo)?|abr(?:il)?|may(?:o)?|jun(?:io)?|jul(?:io)?|ago(?:sto)?|sep(?:tiembre)?|oct(?:ubre)?|nov(?:iembre)?|dic(?:iembre)?)(?:\s+(?:de\s+)?(20\d{2}))?\b/g,(_,d,m,a)=>{
                marcas=true;encontradas.push(iso(a?Number(a):y,meses.indexOf(m.slice(0,3))+1,d));return ' ';});
            const dias={domingo:0,dom:0,lunes:1,lun:1,martes:2,mar:2,miercoles:3,mie:3,jueves:4,jue:4,viernes:5,vie:5,sabado:6,sab:6};
            for(const [dia,n]of Object.entries(dias))if(new RegExp('\\b'+dia+'\\b').test(sinMeses)){
                marcas=true;
                if(reserva.fecha_checkin&&reserva.fecha_checkout&&reserva.fecha_checkout>=reserva.fecha_checkin){
                    for(let d=reserva.fecha_checkin,i=0;d<=reserva.fecha_checkout&&i<366;d=sumarDias(d,1),i++)
                        if(new Date(d+'T12:00:00Z').getUTCDay()===n)encontradas.push(d);
                }
            }
            return {marcas,fechas:[...new Set(encontradas)]};
        }
        const propia=fechas(propios),heredada=fechas(fuente);
        // Una fecha de otra instrucción no acredita el día de esta prestación.
        const contexto=propia.marcas?propia:heredada.marcas&&fuente!==propios?{marcas:true,fechas:[]}:heredada;
        const explicita=servicio.fecha_servicio||servicio.fecha;
        const inferible=Number.isInteger(reserva.noches)&&reserva.noches<=1;
        const fecha=explicita?(/^\d{4}-\d{2}-\d{2}$/.test(explicita)&&iso(...explicita.split('-'))===explicita?explicita:null):
            (contexto.marcas?(contexto.fechas.length===1?contexto.fechas[0]:null):
            codigo==='lateCheckout'?reserva.fecha_checkout:inferible?reserva.fecha_checkin:null);
        return {codigo,fecha,hora,servicio};
    }
    function fuenteServicioIncorporado(s){
        const revision=s.libro_revision_admin_v1;
        let texto,item_id;
        if(revision){
            try{
                const firma=JSON.parse(revision.firma),hora=v=>String(v||'').match(/^(\d{1,2}):(\d{2})/)?.slice(1).map((x,i)=>i?x:x.padStart(2,'0')).join(':')||'';
                const estado={id:s.id,reserva_id:s.reserva_id,estadia_id:s.estadia_id,catalogo_servicio_id:s.catalogo_servicio_id,
                    recurso_id:s.recurso_id||null,fecha_servicio:s.fecha_servicio,hora_inicio:hora(s.hora_inicio),hora_fin:hora(s.hora_fin),
                    cantidad:Number(s.cantidad),personas:Number(s.personas),total:Number(s.total),precio_unitario_aplicado:Number(s.precio_unitario_aplicado),
                    monto_adicional:Number(s.monto_adicional),tipo_cobro:s.tipo_cobro,estado_servicio:s.estado_servicio};
                if(revision.version!==1||revision.modo!=='actualizar'||firma[0]!==1||firma[1]!==revision.item_id||
                    !Object.entries(estado).every(([k,v])=>revision.estado?.[k]===v))return null;
                texto=firma[2]?.texto;item_id=revision.item_id;
            }catch(_){return null;}
        }else{
            const m=String(s.observaciones||'').match(/^Importado desde Libro de Reserva\.\s*([\s\S]*?)\s*\[HAKU-LIBRO-SERVICIO:(srv:[^\]\r\n]+)\]/);
            if(!m)return null;texto=m[1];item_id=m[2];
        }
        return texto&&/^srv:/.test(item_id||'')?{texto,item_id}:null;
    }
    function mesHoja(hoja) {
        const m=String(hoja).trim().match(/^(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)\s*(\d{2}|\d{4})$/i);
        if(!m)return null;
        const year=m[2].length===2?2000+Number(m[2]):Number(m[2]);
        return year>=2000&&year<=2099?`${year}-${String(meses.indexOf(m[1].toLowerCase())+1).padStart(2,'0')}`:null;
    }

    function tramoMensual(r) {
        const hoja=r.coordenadas_origen?.hoja||r.hoja;
        const mes=mesHoja(hoja),entrada=r.fecha_checkin,salida=r.fecha_checkout;
        const valida=f=>/^\d{4}-\d{2}-\d{2}$/.test(f||'')&&iso(...f.split('-'))===f;
        if(r.tipo_estadia!=='alojamiento'||r.tramos_mensuales?.length||!mes||!r.id||!Number.isInteger(Number(r.cabana))||Number(r.cabana)<=0||
            !valida(entrada)||!valida(salida)||entrada>=salida||entrada.slice(0,7)!==mes||sumarDias(salida,-1).slice(0,7)!==mes)return null;
        const noches=(Date.parse(salida)-Date.parse(entrada))/86400000;
        if(noches!==Number(r.noches))return null;
        return {reserva:r,hoja,entrada,salida,noches,declaradas:r.noches_texto_efectivas??r.noches_texto,
            inicio:entrada.endsWith('-01'),fin:salida.endsWith('-01')};
    }

    function hojasContiguasParaReservas(reservas,hojas) {
        const requeridas=new Set(),mesesVecinos=new Set();
        for(const reserva of reservas){
            for(const tramo of reserva.tramos_mensuales||[])requeridas.add(tramo.hoja);
            const tramo=tramoMensual(reserva);
            if(tramo?.inicio)mesesVecinos.add(sumarDias(tramo.entrada,-1).slice(0,7));
            if(tramo?.fin)mesesVecinos.add(tramo.salida.slice(0,7));
        }
        return hojas.filter(hoja=>requeridas.has(hoja)||mesesVecinos.has(mesHoja(hoja)));
    }

    function consolidarEstadiasMensuales(reservas) {
        const tramos=reservas.map((r,indice)=>{
            const tramo=tramoMensual(r);
            return tramo&&(tramo.inicio||tramo.fin)?{...tramo,indice,siguientes:[],anteriores:[]}:null;
        }).filter(Boolean);
        const clave=(r,fecha)=>`${Number(r.cabana)}|${fecha}`;
        const entradas=new Map();
        for(const tramo of tramos.filter(t=>t.inicio)){
            const key=clave(tramo.reserva,tramo.entrada);
            if(!entradas.has(key))entradas.set(key,[]);
            entradas.get(key).push(tramo);
        }
        const documento=r=>documentoCanon(r.rut_documento,r.tipo_documento);
        const telefono=r=>String(r.telefono||'').replace(/\D/g,'');
        for(const a of tramos.filter(t=>t.fin))for(const b of entradas.get(clave(a.reserva,a.salida))||[]){
            if(!mismaPersona(a.reserva.titular,b.reserva.titular)||
                documento(a.reserva)&&documento(b.reserva)&&documento(a.reserva)!==documento(b.reserva)||
                a.declaradas===a.noches&&b.declaradas===b.noches)continue;
            a.siguientes.push(b);b.anteriores.push(a);
        }
        const consolidadas=new Map(),absorbidas=new Set();
        for(const primero of tramos.filter(t=>!t.anteriores.length&&t.siguientes.length===1)){
            const cadena=[primero];
            let ultimo=primero;
            while(ultimo.siguientes.length===1&&ultimo.siguientes[0].anteriores.length===1){
                ultimo=ultimo.siguientes[0];cadena.push(ultimo);
            }
            if(cadena.length<2||ultimo.siguientes.length)continue;
            const noches=cadena.reduce((total,t)=>total+t.noches,0),r=primero.reserva;
            const repetido=normalizar(r.texto_original),doc=documento(r);
            const correo=normalizar(r.correo),tel=telefono(r);
            const mismoRegistro=t=>doc&&doc===documento(t)||repetido&&repetido===normalizar(t.texto_original)||
                correo&&correo===normalizar(t.correo)&&tel.length>=9&&tel===telefono(t);
            // Una ficha copiada íntegra a la hoja siguiente conserva su fecha de registro y contacto.
            const fichaRepetida = Boolean(repetido && r.fecha_ingreso_libro && (doc || correo || tel.length >= 9)) &&
                !declaracionesNochesReserva(r.texto_original).length &&
                cadena.every(({reserva:t,declaradas}) => declaradas == null && t.geometria_inequivoca === true &&
                    t.fecha_ingreso_libro === r.fecha_ingreso_libro && normalizar(t.texto_original) === repetido);
            const sinConflictos=cadena.every(t=>!t.reserva.ocupacion_contradictoria)&&
                ['adultos','ninos','huespedes_total','huespedes_grupo','mascotas','estado_confirmacion'].every(campo=>
                new Set(cadena.map(t=>t.reserva[campo]).filter(v=>v!=null&&v!=='no_determinado')).size<=1);
            const documentos=new Set(cadena.map(t=>documento(t.reserva)).filter(Boolean));
            if(!sinConflictos||documentos.size>1||!cadena.every(({reserva:t,declaradas})=>(declaradas===noches||fichaRepetida)&&
                !t.advertencias?.length&&!t.advertencias_validacion?.length&&!t.cancelaciones_contradictorias?.length&&
                !t.noches_extension_ambigua&&!/cancelad|no[\s_-]*show/.test(normalizar(t.estado_operativo))&&mismoRegistro(t)))continue;
            const juntar=campo=>[...new Map(cadena.flatMap(t=>t.reserva[campo]||[]).map(v=>[JSON.stringify(v),v])).values()];
            const fichas=cadena.map(t=>t.reserva);
            const estado=ultimo.reserva.estado_operativo==='checked_out'?'checked_out':
                fichas.some(f=>f.estado_operativo==='hospedada')?'hospedada':ultimo.reserva.estado_operativo;
            consolidadas.set(primero.indice,{...r,fecha_checkout:ultimo.salida,noches,
                fechas_ocupadas:Array.from({length:noches},(_,i)=>sumarDias(primero.entrada,i)),
                estado_operativo:estado,texto_original:[...new Set(fichas.flatMap(f=>separarCampos(f.texto_original||'')))].join(' // '),
                notas_importantes:juntar('notas_importantes'),pagos_pendientes:juntar('pagos_pendientes'),
                notas_interpretacion:juntar('notas_interpretacion').filter(t=>!/^El texto del Libro indica \d+ noches?, pero la geometría abarca /.test(t)),
                advertencias_informativas:juntar('advertencias_informativas'),
                servicios:juntar('servicios'),menciones_servicio:juntar('menciones_servicio'),
                pagos:juntar('pagos'),pagos_sin_asociacion:juntar('pagos_sin_asociacion'),
                cobertura_pagos:fichas.every(f=>f.cobertura_pagos===true),
                tramos_mensuales:cadena.map(t=>({id:t.reserva.id,hoja:t.hoja,origen:t.reserva.coordenadas_origen,
                    fecha_checkin:t.entrada,fecha_checkout:t.salida}))});
            for(const tramo of cadena.slice(1))absorbidas.add(tramo.indice);
        }
        const porRevisar=new Set(tramos.filter(t=>t.anteriores.length||t.siguientes.length||t.declaradas>t.noches).map(t=>t.indice));
        return reservas.flatMap((r,i)=>absorbidas.has(i)?[]:consolidadas.get(i)||
            (porRevisar.has(i)?{...r,continuidad_mensual_por_revisar:true,advertencias:[...new Set([...(r.advertencias||[]),
            'Revisa la continuidad de esta estadía entre las hojas de fin e inicio de mes.'])]}:releerFicha(r)));
    }

    root.HAIKU_LIBRO_SEMANTICA = Object.freeze({ soloTotal, totalPersonas, distinguirReparto, mapearConceptoServicio, referenciaServicioLibro, fuenteServicioIncorporado, analizarTitular, normalizarHoja, normalizar, normalizarDocumento, documentoCanon, evidenciaTransferencia, separarCampos, iso, sumarDias, fechaTexto, meses, mesHoja, hojasContiguasParaReservas, consolidarEstadiasMensuales, asociar, compararVersiones, mismaPersona, reservaYCancelacionCoinciden, clavesTitular, varianteTitular, fuente, monto,
        servicios, interpretarConceptoPago, clasificarFragmentoServicio, clasificarIntencionFinanciera, promocionReserva, parsearUnidadesMasaje, horasDeServicio, esNotaPrecaucionMasaje, textoSinHorasParaFecha, SEMANTICA_SERVICIO, INTENCION_FINANCIERA,
        evidenciaIntencionOperativaServicio, leerOcupacion, preparacionAlojamiento, soloPreparacionAlojamiento, conservaPreparacion, releerNotasFullDay });
    if (typeof module !== "undefined") module.exports = root.HAIKU_LIBRO_SEMANTICA;
})(typeof self !== "undefined" ? self : globalThis);

