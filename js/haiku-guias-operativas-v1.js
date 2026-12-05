/* Guías locales de los manuales entregados por recepción. Sólo orientación: sin escrituras operativas. */
(function(root){
    'use strict';
    if(root.HAIKU_GUIAS_OPERATIVAS_V1)return;
    const fuentes={manager:'INGRESOS MANAGER.docx',reservas:'PROCESO DE RESERVAS.docx',pagos:'PROCESO DE RESERVAS.docx',sii:'Instructivos del SII'};
    const paso=(titulo,items,datos=[],nota='',recortes)=>({titulo,items,datos,nota,...(recortes&&{recortes})});
    const fechaBancoDDMMAA='Fecha del banco en formato DDMMAA';
    const numeroTarjeta='Último dígito del año del cobro + código de autorización + mes (2 dígitos). Conserva los ceros del código; sustituye cada letra por 0.';
    const ejemploNumero='Ejemplo: cobro en diciembre de 2026, autorización 001234 → 600123412. No copies la fecha ni el código de los ejemplos del manual.';
    const rutManager='Extranjero · 66666666-6\nChileno · RUT real del titular, sin puntos y con guion';
    const rutBooking='Booking · Usa 55555555-5 para el cliente chileno si Booking no informa su RUT.';
    const rutaComprobantes='En Manager, ve a Finanzas → Comprobantes.';
    const cabeceraTraspaso=[rutaComprobantes,'Pulsa Ingresar, completa la cabecera y pulsa OK.'];
    // Los recortes de acciones se muestran junto a la indicación; el primer campo muestra su recorte.
    const verificarManager=paso('Comprobar el registro',[
        'Ve a Manager → Ventas → Menú de Ventas → Impresiones en Caja.',
        'Abre Detalle de pago y verifica que figure pagado antes de retirarlo del listado con un clic.'
    ],[],'',[[0,'ruta-caja'],[1,'detalle-pago']]);
    const conflictoEfectivo='Los manuales se contradicen: Ingresos Manager indica que el alojamiento en efectivo no se ingresa en Manager y lleva sólo boleta con el RUT de la Sra. Naifi; Proceso de reservas menciona Manager sin detallar el ingreso. Confirma esta regla con administración antes de hacer un asiento.';
    function transferencia(existente){return [
        paso(existente?'Abrir el comprobante del día':'Crear el comprobante',existente?[
            rutaComprobantes,'Pulsa la flecha hacia abajo, elige tipo I y pulsa OK.',
            'Abre el comprobante de la fecha que necesitas cargar. Selecciona y abre ARE; pulsa Ingresar.'
        ]:[rutaComprobantes,'Pulsa Ingresar, completa la cabecera y pulsa OK.'],existente?[]:[
            ['Glosa','Abono Clientes Reservas [fecha que indica el banco]'],['Tipo de comprobante','I']
        ],'',existente?[[0,'ruta-comprobantes'],[1,'filtro-i'],[2,'lista-comprobantes']]:
            [[0,'ruta-comprobantes'],[1,'ingresar'],['Glosa','glosa-transferencia'],['Tipo de comprobante','tipo-i']]),
        paso('Ingresar el abono ARE',['Identifica al titular de la reserva, aunque haya transferido otra persona.','Completa los campos y pulsa OTRO.'],[
            ['Tipo de documento','ARE'],['N.º de documento',existente?'Fecha del banco DDMMAA + correlativo que corresponda (ej.: 0112252).':fechaBancoDDMMAA+' (ej.: 011225).'],
            ['Haiku','1'],['RUT',rutManager],['Glosa','Copia y pega el detalle del movimiento bancario'],['Haber','Monto reflejado en el banco']
        ],'',[[1,'otro-are'],['Glosa','glosa-are'],['Tipo de documento','are'],['RUT','rut']]),
        paso('Cuadrar con ABB$',['Completa la contrapartida y usa Cuadrar H=D.'],[
            ['Tipo de documento','ABB$'],['N.º de documento',fechaBancoDDMMAA]
        ],'Si el comprobante ya existía, mantén la correlación indicada por Manager; no reemplaces un movimiento anterior.',
            [[0,'cuadrar-abb'],['Tipo de documento','abb']]),verificarManager
    ];}
    function webpay(tipo,futuro=false){return [
        paso(futuro?'Identificar la venta directa':'Obtener la cartola Transbank',futuro?[
            'Ten a mano la fecha de venta, tipo de tarjeta, autorización y monto del pago directo para una reserva futura.',
            'El manual indica registrarlo como WebPay: TXC + AC+P, tanto con débito como con crédito.'
        ]:[
            'En Transbank entra a Mis ventas → Cartola de movimientos. Elige la fecha o semana.',
            'Selecciona todos los comercios excepto 32161154 y descarga el informe.',
            `Ubica la venta${tipo?' con tarjeta de '+tipo:''}. Revisa fecha de venta, tipo de tarjeta, terminación, autorización y monto.`
        ],[],'',futuro?[[1,'txc']]:undefined),
        paso('Crear el comprobante T',cabeceraTraspaso,[
            ['Glosa','Abono Clientes Reservas TBK [fecha de venta]'],['Tipo de comprobante','T']
        ],'',[[0,'ruta-comprobantes'],[1,'ingresar-t'],['Glosa','glosa-webpay'],['Tipo de comprobante','tipo-t']]),
        paso('Ingresar TXC',['Completa la primera línea con los datos de la venta.'],[
            ['Tipo de documento','TXC'],['N.º de documento',numeroTarjeta],['Haiku','1'],
            ['Glosa','Folio << **** **** **** [últimos 4 dígitos] [marca de tarjeta]'],['Debe','Monto del informe']
        ],ejemploNumero+' El ejemplo TXC del documento empieza con 5, aunque su regla escrita indica 6 para 2026.',
            [['Glosa','glosa-documento'],['Tipo de documento','txc']]),
        paso('Completar AC+P',['Crea o selecciona al huésped en Manager.','Cuadra D=H y pulsa OK.'],[
            ['Tipo de documento','AC+P'],['N.º de documento','El mismo número usado en TXC'],['RUT',rutManager]
        ],'',[[1,'cuadrar-acp'],['RUT','rut'],['Tipo de documento','acp']]),verificarManager
    ];}
    function booking(virtual=false){return [
        paso('Crear el comprobante T',cabeceraTraspaso,[
            ['Glosa',virtual?'Abono Cliente Reserva Extranjero (cargo virtual)':'Abono Clientes Reserva Booking [fecha del cobro]'],
            ['Tipo de comprobante','T'],['Fecha','Fecha del cobro']
        ],'',[[0,'ruta-comprobantes'],[1,'ingresar-t'],['Glosa','glosa-cabecera'],['Tipo de comprobante','tipo-t']]),
        paso('Ingresar el cobro TCR',['Usa el monto efectivamente cobrado y pulsa OTRO.'],[
            ['Tipo de documento','TCR'],['N.º de documento',numeroTarjeta],['Haiku','1'],
            ['Glosa','Detalle de la reserva: CAB + noches + fecha de check-in'],['Debe','Monto cobrado']
        ],ejemploNumero,[[0,'otro-tcr'],['Glosa','glosa-tcr'],['Tipo de documento','tcr']]),
        paso(virtual?'Completar AC+P':'Completar AC+B',['Usa el mismo número de documento de la línea TCR.','Cuadra D=H y pulsa OK.'],[
            ['Tipo de documento',virtual?'AC+P':'AC+B'],['N.º de documento','El mismo número usado en TCR'],
            ['RUT',rutManager,virtual?'':rutBooking]
        ],'',[[1,virtual?'cuadrar-acp':'cuadrar-acb'],['RUT','rut'],['Tipo de documento',virtual?'acp':'acb']]),verificarManager
    ];}
    const abrirPagoBove=paso('Abrir el pago del BOVE',['Genera el BOVE. En Detalles de pago, selecciona Cancelar Varios.',
        'Haz doble clic en el E-Bove y cierra esa ventana. En la ventana que queda, pulsa Ingresar.'],
        [],'',[[0,'cancelar-varios'],[1,'ingresar-bove']]);
    function checkin(tipo){return [
        abrirPagoBove,
        paso('Registrar el saldo con '+tipo,['Completa el documento con los datos del cobro.','Cuadra D=H y pulsa OK.'],[
            ['Tipo de documento',tipo==='débito'?'RECO':'TCR'],['N.º de documento',numeroTarjeta],['Haiku','1'],
            ['Glosa','Detalle de la reserva: CAB + noches + fecha de check-in']
        ],ejemploNumero,[[1,tipo==='débito'?'cuadrar-reco':'cuadrar-tcr'],
            ['Glosa',tipo==='débito'?'glosa-reco':'glosa-tcr'],['Tipo de documento',tipo==='débito'?'reco':'tcr']]),verificarManager
    ];}
    const saldoEfectivo=[
        abrirPagoBove,
        paso('Registrar el saldo en efectivo',[
            'Selecciona el tipo de documento indicado y registra el importe del segundo pago recibido en efectivo.',
            'Comprueba que el pago cuadre y pulsa OK.'
        ],[['Tipo de documento','EFE8']]),verificarManager
    ];
    const boletaCaja=paso('Retirar la boleta de caja',[
        'En la barra superior de Manager, abre Menú de Ventas → Impresiones en Caja.',
        'Busca el folio y verifica en Detalle de Pago que figure pagado.',
        'Pulsa Imprimir en caja y elige NULA. Comprueba que el folio salió de la cola sin generar una copia física.'
    ],[],'',[[0,'ruta-caja'],[1,'detalle-pago']]);
    const boletaManager=[
        paso('Abrir Boleta de Venta',[
            'En la barra superior de Manager, abre Manager → Ventas → Boleta de Venta. Pulsa Ingresar en la ventana de la boleta.',
            'En BOV N.º, copia el folio emitido en el SII. Marca Afecto o Exento según esa boleta.'
        ],[['Tipo Venta','Abre la lista y selecciona VENTA CABAÑA']],
            '',[[0,'boleta-ruta'],[1,'boleta-folio'],['Tipo Venta','boleta-tipo-venta']]),
        paso('Identificar al cliente',[
            'Escribe el RUT en Cliente, sin puntos y con guion. Si Manager muestra Cliente nuevo, pulsa Sí y completa sólo el nombre.'
        ],[['RUT','Si lo conoces · RUT real del huésped\nSi falta y es chileno · 66666666-6\nSi falta y es extranjero · 55555555-5']],
            '',[['RUT','boleta-cliente'],[0,'boleta-cliente-nuevo']]),
        paso('Completar los datos del pago',[
            'Busca Forma de Pago y Glosa Pago al pie de Boleta de Venta. Tras completarlos, pulsa OK en la barra superior para abrir Detalle de Boleta de Venta.'
        ],[['Forma de Pago','Medio de pago de la reserva'],['Glosa Pago','Concepto al que corresponde el pago']],
            '',[['Forma de Pago','boleta-forma-pago'],['Glosa Pago','boleta-glosa-pago']]),
        paso('Agregar la cabaña e imprimir',[
            'En Código, escribe C y el número de cabaña. El punto separa el número de cabaña de la cantidad de huéspedes.',
            'Comprueba que Total c/IVA coincida con la boleta del SII y pulsa OK.',
            'Con la línea guardada, pulsa Imprimir y elige el formato de la boleta. Vuelve a Boleta de Venta y verifica que aparezca el código.'
        ],[['C4','Loft Clásico 4'],['C3.2','Loft Clásico 3 para dos personas']],
            '',[[0,'boleta-codigo'],[2,'boleta-imprimir']]),
        paso('Cuadrar la boleta con los pagos',[
            'Vuelve a Boleta de Venta y abre Detalles de pago… al pie de la ventana.',
            'Pulsa Cancelar varios en Detalle de pagos. Si aparece Identifique el Cliente, verifica el RUT y confirma.',
            'Selecciona la boleta recién ingresada y los comprobantes de esa reserva. Comprueba que cubran el total y pulsa OK.'
        ],[],'Con un RUT genérico, comprueba el folio y la referencia de cada comprobante antes de seleccionarlo.',
            [[0,'boleta-detalles-pago'],[1,'boleta-cancelar-varios'],[2,'boleta-seleccion']]),
        boletaCaja
    ];
    const airbnbManager=[
        paso('Usar el total de Cloudbeds para la boleta',[
            'En el calendario de Cloudbeds, abre la reserva y busca Total general en la pestaña Reserva. Verifica cabaña, noches y titular, y copia el desglose del correo Airbnb al Libro.',
            'Usa el Total general de Cloudbeds en el Libro y para emitir la boleta en el SII. Carga ese mismo folio y total con la opción Ingresar boleta.'
        ],[['Total de la boleta','Ejemplo · $165.600']], '',[[0,'airbnb-total-cloudbeds']]),
        paso('Comprobar el abono de Airbnb',[
            'En Santander Office Banking, abre Cuentas corrientes → Saldos y movimientos. Cruza el aviso de cobro de Airbnb con la reserva y comprueba el depósito en el banco.',
            'Registra en el Libro la fecha efectiva del abono. Si un depósito agrupa varias reservas, identifica el importe que corresponde a esta estadía.'
        ],[['Abono recibido','Ejemplo · $139.160']],
            'La boleta queda pendiente en caja hasta verificar el abono y cuadrar el comprobante.',[[0,'airbnb-ruta-abonos']]),
        paso('Abrir el comprobante de medios de pago',[
            'Abre Manager → Ventas → Boleta de Venta y busca el folio. Desde Detalles de pago… pulsa Cancelar varios y confirma al cliente si Manager lo solicita.',
            'Haz doble clic en el E-BOV de ese folio y cierra la lista. En el Detalle del Comprobante de Medios de Pago, pulsa Ingresar para completar las líneas que falten.'
        ],[['Tipo de comprobante','P'],['E-BOV · Haber','Clientes · Total de la boleta']],
            '',[[0,'boleta-cancelar-varios'],[1,'boleta-seleccion'],['Tipo de comprobante','airbnb-comprobante-p']]),
        paso('Aplicar el abono ARE',[
            'Si el ARE ya está registrado, vincúlalo a la reserva y verifica su número, fecha, RUT y monto.'
        ],[['Tipo documento','ARE · Anticipo cliente por Reserva'],['Cuenta Contable','210301 · Anticipo de Clientes'],
            ['Fecha','Fecha efectiva del abono en el banco'],
            ['Documento N.º',fechaBancoDDMMAA+'. Si ya hay un ARE de esa fecha, agrega el correlativo según el orden de ingreso.',
                'Ejemplo · 06/07/2026 → 060726. Con correlativo 6 → 0607266. En la captura figura como 607266.'],
            ['Haiku','1'],['Debe','Importe recibido de Airbnb']], '',[['Tipo documento','airbnb-are']]),
        paso('Aplicar la diferencia ANP',[
            'Identifica el ANP por su número y proveedor RADAR CHILE SPA. Si necesitas agregar la línea, selecciona ANP en Tipo documento y el proveedor en RUT.',
            'Resta al total de la boleta el abono recibido. Usa ese resultado en Debe y verifica la fecha y el número del documento ANP.'
        ],[['Tipo documento','ANP · Anticipo a Proveedores'],['Cuenta Contable','110701 · Anticipos a proveedores nacionales'],
            ['Documento N.º','Referencia del ANP de esa reserva',
                'Ejemplo · El abono del 06/07/2026 corresponde a 060726 en DDMMAA. En la captura, el ANP figura como 60726.'],
            ['Haiku','1'],['Debe','Total de la boleta menos abono recibido']], '',[['Tipo documento','airbnb-anp']]),
        paso('Comprobar el cuadre antes de cerrar',[
            'Comprueba que Debe y Haber sumen el mismo importe y pulsa OK. Confirma que la boleta quede pagada.',
            'Si falta el ARE, el ANP o su referencia, deja el cierre pendiente hasta completar el comprobante.'
        ],[['E-BOV · Haber','$165.600 · Total de la boleta'],['ARE · Debe','$139.160 · Abono recibido'],
            ['ANP · Debe','$26.440 · Diferencia'],['Total Debe y Haber','$165.600 por cada lado']],
            'El correo informa $20.840 de comisión en este caso. Para el ANP, usa la diferencia del cuadre.',[[0,'airbnb-cuadre']]),
        boletaCaja
    ];
    const correoInicial=paso('Verificar el correo de reserva',[
        'Revisa nombre, correo, cantidad de personas, entrada, salida, noches y precio.',
        'Identifica el origen: motor Cloudbeds, Booking, Airbnb o reserva directa en recepción.'
    ]);
    const libro=paso('Ingresar la reserva al Libro',[
        'En Cloudbeds abre el huésped → Datos de la reserva → Detalles del huésped.',
        'Transcribe nombre, RUT, correo, teléfono, personas y noches en las celdas de la estadía.',
        'Agrega fecha de procesamiento e iniciales de quien la procesa. Escribe en rojo mascotas, cama adicional y solicitudes.',
        'Reserva pendiente de pago: rosa claro. Pagada y confirmada: morado claro. WebPay sin confirmar conserva el rosa claro.'
    ]);
    const correoPrereserva=paso('Enviar el detalle de pre-reserva',[
        'Responde el correo inicial y cambia el destinatario por el correo del huésped.',
        'Usa Confirmación pre-reserva de la plantilla general. Ajusta titular, fechas, noches, cabaña, tarifa y abono.',
        'Adjunta políticas, normativas y contrato de mascotas. Relee todo antes de enviar.',
        'Deja la etiqueta Pendiente de pago 50% o 100%, según corresponda.'
    ],[],'La plantilla general y los archivos para adjuntar no están incluidos en estos dos manuales; utiliza los documentos de recepción.');
    const pagoLibro=(titulo,descripcion,color)=>paso(titulo,descripcion,[
        ['1 · Fecha','Fecha real del pago o del banco según el medio'],['2 · Detalle','Nombre + referencia del pago + iniciales + PEND. BOVE Y MANAGER'],
        ['3 · Estadía','Cabaña y cantidad de noches'],['4 · Monto','Monto efectivamente pagado'],['Color',color]
    ]);
    const webpayLibro=[
        paso('Comprobar el aviso WebPay',['Abre el correo WebPay, verifica el código de autorización, tipo de tarjeta y monto.',
            'Imprime sólo el comprobante de ese huésped: pueden llegar varios WebPay juntos.']),
        pagoLibro('Anotar WebPay en el Libro',['Ve al día de la reserva y baja a la zona de pagos.',
            'En el detalle escribe: [nombre] // WebPay por confirmar // aut. [código] // [crédito o débito] // [iniciales] // PEND. BOVE Y MANAGER.'
        ],'Azul claro'),
        paso('Distinguir recibido de confirmado',['Envía Acuse de recibo WebPay mientras se valida el pago.',
            'La captura del manual indica validación por administración en 24 a 48 horas; después se envía la confirmación.',
            'Pasa la reserva a morado claro sólo cuando el WebPay esté confirmado.'])
    ];
    const transferenciaLibro=[
        paso('Verificar la transferencia en el banco',['En Santander Office Banking abre Cuentas corrientes → Saldos y movimientos.',
            'Busca la transferencia y comprueba que esté reflejada, aunque ya haya llegado el comprobante por correo.',
            'Copia la descripción del movimiento e imprime el comprobante. Comprueba la fecha del banco: en fines de semana puede figurar el lunes siguiente.']),
        pagoLibro('Anotar la transferencia en el Libro',['En la zona de pagos del día de la reserva, usa la fecha comprobada en el banco.',
            'Detalle: [huésped] // [descripción exacta del banco] // [iniciales] // PEND. BOVE Y MANAGER.'
        ],'Blanco')
    ];
    const posLibro=[pagoLibro('Anotar el pago de recepción',['Toma los datos del voucher Transbank; se usa también para walk-in.',
        'Detalle: [huésped] // BOVTAR [código de autorización] // folio [número de operación] // [crédito o débito] // [iniciales] // PEND. BOVE Y MANAGER.'
    ],'Azul claro')];
    const efectivoLibro=[
        paso('Preparar el sobre del efectivo',['Anota nombre, RUT, cabaña, fecha de check-in y monto recibido en un sobre.']),
        paso('Anotar efectivo en el Libro',['En la zona de pagos registra fecha, huésped, efectivo, monto e iniciales; indica cabaña y noches.',
            'Deja la casilla de pago en verde claro.'],[],conflictoEfectivo)
    ];
    const airbnbLibro=[
        paso('Revisar el correo Airbnb',['Comprueba el código de confirmación y asigna la etiqueta Airbnb al correo.',
            'Copia el desglose desde “El viajero ha pagado” hasta “Ganas”: conserva total, comisiones y lo que recibe el alojamiento.']),
        paso('Anotar Airbnb en el Libro',['Pega el desglose del correo en la zona de pagos; no confundas el total del viajero con la ganancia del alojamiento.'],[
            ['Fecha','Vacía mientras no se refleje la transferencia'],['Detalle','Desglose copiado del correo Airbnb'],
            ['Estadía','Cabaña y noches'],['Monto','Total general de Cloudbeds, igual al de la boleta'],['Color','Naranjo claro, como el ejemplo del manual']
        ],'El manual describe una transferencia que puede tardar 2 a 3 semanas. Al verificar el abono en el banco, continúa en Ingresos Manager → Cuadrar pago Airbnb.')
    ];
    const bookingLibro=[
        paso('Identificar la reserva Booking',['Revisa el correo de Booking y el del motor Cloudbeds.',
            'Etiqueta el primero como Booking; el del motor como Booking y Pendiente de pago y/o fecha de la reserva.',
            'En el portal Booking busca al huésped y abre Datos de la reserva.']),
        paso('Preparar el cobro Booking',['Según este manual, una noche se cobra al 100%; más de una noche, al 50%. Comprueba el importe de esa reserva.',
            'Consulta la tarjeta desde Ver datos de tarjeta en Booking, con el acceso autorizado. Usa sus datos directamente en el terminal.'],[],
            'El manual propone imprimir los datos de la tarjeta. Esta guía no los reproduce ni pide pegarlos en Haku; conserva el comprobante del cobro.'),
        paso('Realizar Check-in en el terminal',['Selecciona VISA-MC-AMEX-DINERS → opción 2 Hotel → opción 1 Check-in.',
            'Ingresa el monto y pulsa el botón verde. Introduce el número de tarjeta y su vencimiento cuando el terminal lo solicite.']),
        paso('Completar Check-out y recoger vouchers',['Vuelve a VISA-MC-AMEX-DINERS → opción 2 Hotel → opción 3 Check-out.',
            'Introduce nuevamente la tarjeta y confirma el mismo monto de la operación anterior. Recoge los vouchers: copia comercio y copia cliente.',
            'Check-in y Check-out son pasos del terminal descritos en el manual; no cambian el estado de la estadía en Proyecto H.']),...posLibro
    ];
    const cloudbeds=[
        paso('Abrir Añadir pago en Cloudbeds',['Busca la reserva del huésped → Datos de reservas → Folio.',
            'Selecciona Añadir o reembolsar pago → Añadir pago.']),
        paso('Completar y guardar el pago',['Comprueba huésped, habitación, cantidad y método de pago.',
            'Copia la fila del Libro, desde la fecha hasta el monto, y pégala en Notas del pago.',
            'Revisa la fecha de publicación: la captura tiene marcada “Publicar con fecha y hora actuales”. No confundas esa opción con la fecha real del comprobante.',
            'Comprueba los datos y pulsa Guardar.'])
    ];
    const tarjeta=paso('Imprimir la tarjeta de registro',['En la reserva Cloudbeds abre Acciones, arriba a la derecha.',
        'Selecciona Imprimir tarjetas de registro. También aparece en Detalles del huésped.']);
    function confirmarCorreo(webpay=false){return paso(webpay?'Enviar acuse de recibo WebPay':'Enviar confirmación del pago',[
        webpay?'Usa Acuse de recibo WebPay de la plantilla general. Si ya fue validado, usa la confirmación correspondiente.':
            'Para transferencia, Booking o Airbnb, usa Confirmación de pago de la plantilla general cuando tengas el comprobante correspondiente.',
        'Personaliza el mensaje y verifica titular, fechas, noches, tarifa y abono. Adjunta políticas, normativas y contrato de mascotas.',
        'Revisa las etiquetas. Cuando la reserva esté pagada y confirmada, retira el correo de Recibidos.'
    ]);}
    const medios={webpay:{nombre:'WebPay',pasos:webpayLibro},transferencia:{nombre:'Transferencia',pasos:transferenciaLibro},
        booking:{nombre:'Booking',pasos:bookingLibro},airbnb:{nombre:'Airbnb',pasos:airbnbLibro},
        pos:{nombre:'Tarjeta en recepción',pasos:posLibro},efectivo:{nombre:'Efectivo',pasos:efectivoLibro}};
    const anularBoletaSii='https://www.sii.cl/ayudas/boleta_electronica_voucher/anular_una_boleta_electronica_estando_inscrito_en_facturacion_electronica.pdf';
    const emitirFacturaSii='https://www.sii.cl/destacados/factura_electronica/guias_ayuda/emitir_factura_electronica.pdf';
    const formularioFacturaSence='https://sence.gob.cl/sites/default/files/noticias-files/factura_sii-como_agregar_oc.pdf';
    const pasoSii=(titulo,instruccion,datos,nota,archivo,ancho,alto,fuente)=>({
        ...paso(titulo,[instruccion],datos,nota),
        imagenSii:{archivo:'sii/'+archivo,titulo,alt:'Pantalla del SII · '+titulo,ancho,alto,fuente,zoom:true}
    });
    const pasosSii=[
        pasoSii("Antes de entrar al SII", "Ten a mano la boleta original, los datos de facturación del cliente y un usuario autorizado para firmar por Haiku.",[
            ["Boleta original", "Folio, fecha, tipo afecta o exenta, total y receptor si aparece."],
            ["Datos del cliente", "RUT, razón social, giro, dirección, comuna y correo para enviar el PDF."],
            ["Acceso para firmar", "Confirma que Haiku figure como emisor y que el usuario tenga disponible su certificado digital."]
        ],"Para reemplazar una boleta por factura, comprueba que puedes abrir el formulario de factura antes de firmar la anulación.","servicios-en-linea-hd.png",2340,960,"https://www.sii.cl/"),
        pasoSii("Abre Factura electrónica", "Desde la portada de sii.cl abre Servicios online y elige Factura electrónica.",[
            ["Opción", "Servicios online → Factura electrónica."]
        ],"Esta ruta corresponde a Haiku si opera en el sistema gratuito de facturación del SII.","servicios-en-linea-hd.png",2340,960,"https://www.sii.cl/"),
        pasoSii("Entra al sistema gratuito", "En el menú de Factura electrónica, abre Sistema de facturación gratuito del SII.",[
            ["Opción", "Sistema de facturación gratuito del SII."]
        ],"","sistema-gratuito-hd.png",2340,1150,"https://www.sii.cl/servicios_online/1039-.html"),
        pasoSii("Abre el selector de empresa", "En el sistema gratuito, pulsa Seleccione la empresa con la que desea operar.",[
            ["Opción", "Seleccione la empresa con la que desea operar."]
        ],"","seleccionar-empresa.png",483,384,anularBoletaSii),
        pasoSii("Identifícate en el SII", "Ingresa con un usuario autorizado. El portal muestra los métodos de identificación disponibles.",[
            ["Inicio de sesión", "Clave Tributaria, ClaveÚnica o certificado digital, según las opciones habilitadas."]
        ],"La identificación para entrar y la firma electrónica del documento son pasos distintos.","autenticacion.png",482,376,anularBoletaSii),
        pasoSii("Selecciona Haiku", "En el listado, elige la empresa emisora y continúa.",[
            ["Razón social", "HAIKU CABAÑAS SPA"],
            ["RUT emisor", "76.411.158-3"]
        ],"Si Haiku no figura, coordina el acceso con una persona autorizada antes de seguir.","seleccion-haiku.png",480,391,anularBoletaSii),
        pasoSii("Abre Nota de crédito electrónica", "En Emisión de documentos tributarios electrónicos (DTE), selecciona Nota de crédito electrónica.",[
            ["Documento original", "Antes de elegir ruta, revisa si estás corrigiendo una boleta de ventas o una factura."]
        ],"","menu-nota-credito.png",1120,442,anularBoletaSii),
        pasoSii("Opción de abajo · Nota de crédito en blanco", "Si emitiste una boleta en e-Boleta del SII, selecciona la opción inferior de esta pantalla. La ruta es la misma si te pagaron por transferencia o con tarjeta.",[
            ["Boleta emitida en e-Boleta", "Selecciona «Nota de crédito (en blanco)». Luego ingresa el folio de la boleta del SII en Referencias."],
            ["¿Por qué dice «no emitidos por el portal SII»?", "Aquí «portal» se refiere al sistema de facturación. La boleta emitida en e-Boleta del SII también se anula con la opción inferior."]
        ],"En Referencias, usa el folio de la boleta del SII. Registra el medio de pago real en el respaldo de la operación.","nota-en-blanco.png",930,190,anularBoletaSii),
        pasoSii("Verifica los datos del emisor", "Haiku es la empresa que emite la nota. Revisa la fecha de emisión y verifica los datos que trae el SII al seleccionar Haiku.",[
            ["RUT y razón social", "El RUT identifica a la empresa ante el SII · 76.411.158-3. La razón social es el nombre legal · Haiku Cabañas SpA."],
            ["Dirección, comuna y ciudad", "Son los datos del domicilio o sucursal. Consulta «Direcciones» y elige la dirección de Haiku que corresponda."],
            ["Giro", "Es la descripción del negocio. Consulta «Actividades económicas» para verificar el giro registrado de Haiku."],
            ["Act. Econ. · Actividad económica", "Es la actividad inscrita ante el SII. En «Actividades económicas» puedes revisar la descripción y el código registrado para alojamiento."],
            ["Correo y teléfono", "Son los datos de contacto de Haiku. Consúltalos en «Teléfonos y Correos electrónicos»."]
        ],"Dónde consultar · Con acceso a Haiku, entra a Mi SII → Datos personales y tributarios. También puedes cotejar el encabezado de una factura reciente emitida por Haiku.","datos-emisor.png",1056,340,anularBoletaSii),
        pasoSii("Completa los datos del receptor", "Ve a Datos receptor e ingresa el RUT del comprador según los casos que se indican aquí.",[
            ["Si tienes el RUT del comprador", "Ingresa el RUT del comprador de esa boleta. Puedes usarlo aunque la boleta no lo traiga impreso."],
            ["Si no logras obtener sus datos", "Solo en ese caso, el SII permite usar el RUT de Haiku como receptor · 76.411.158-3."],
            ["Revisa los datos del receptor", "Verifica el nombre o razón social y el domicilio del receptor. Completa los campos obligatorios que queden pendientes."]
        ],"Si Haiku queda como receptor, el SII indica clasificar la nota en «No incluir» en el Registro de Compras y Ventas.","datos-receptor.png",1056,557,anularBoletaSii),
        pasoSii("Ingresa el detalle de la boleta", "Ejemplo de anulación total. Full Day de $120.000 pagado por transferencia. Los valores de abajo suponen que la boleta es afecta a IVA y trae una sola línea sin descuento.",[
            ["Nombre Producto", "Full Day, si ese es el servicio que aparece en tu boleta."],
            ["Descrip.", "Déjala sin marcar si el nombre del servicio basta."],
            ["Cantidad", "1, si la boleta original registra un solo Full Day."],
            ["Unidad", "Opcional. Déjala en blanco si la boleta no especifica una unidad."],
            ["Precio", "100840 en este ejemplo afecto. Si la boleta muestra el neto, copia el valor original."],
            ["% Desc.", "En blanco si la boleta no registra descuento."],
            ["SubTotal", "Lo calcula el SII. En este ejemplo queda $100.840 antes del IVA."],
            ["Cod. Producto / Imp. Adic.", "Déjalos sin marcar si la boleta original no los incluye."]
        ],"Antes de firmar, comprueba que el total sea $120.000. En el ejemplo afecto, el IVA es $19.160. Si tu boleta dice exenta, copia el monto exento original y revisa que el IVA quede en $0.","detalle-boleta.png",1034,200,anularBoletaSii),
        pasoSii("Referencia la boleta y valida", "Marca «Referencias» para mostrar los campos donde vinculas la boleta. La fecha que ves en la captura es de ejemplo.",[
            ["Tipo de documento", "Selecciona «Boleta elec.» si la original es afecta a IVA. Si dice exenta, elige «Boleta exenta elec.»."],
            ["Ind.", "Déjala sin marcar. Es el indicador de referencia global, para varios documentos del mismo tipo que no se detallan uno por uno."],
            ["Folio Ref.", "Es el número impreso en la boleta del SII. Escribe 17309 si ese es el número que confirma tu PDF."],
            ["Fecha Ref.", "Copia la fecha de emisión impresa en la boleta original."],
            ["Tipo de anulación", "En el desplegable, elige «ANULA DOC DE REFERENCIA» para anular la boleta completa."],
            ["Razón de referencia", "En el cuadro de texto, escribe «Se anula la boleta para emitir factura por la misma operación»."]
        ],"Pulsa «Validar y visualizar». Compara en la vista previa el tipo de documento, el folio, la fecha y el total con la boleta que estás anulando.","referencias-boleta.png",1056,518,anularBoletaSii),
        pasoSii("Revisa la vista previa", "Compara la vista previa con la boleta original. Corrige cualquier diferencia antes de firmar.",[
            ["Revisa el encabezado", "Haiku como emisor y el receptor que corresponde."],
            ["Revisa la referencia", "Tipo, folio y razón de la anulación."],
            ["Revisa los montos", "Neto, IVA o exento según corresponda, y total de la boleta."]
        ],"Usa Corregir para volver al formulario. Firma cuando los datos cuadren.","previa-nota.png",480,392,anularBoletaSii),
        pasoSii("Firma con el certificado digital", "Pulsa Firmar. Si el certificado está centralizado y el portal lo solicita, ingresa su clave en la pantalla de firma.",[
            ["Quién firma", "La persona autorizada para emitir por Haiku."],
            ["Si el portal no permite firmar", "Confirma con contabilidad el usuario y el certificado antes de volver a intentar."]
        ],"","firma-nota.png",1120,310,anularBoletaSii),
        pasoSii("Guarda la nota emitida", "Cuando el portal confirme el envío, abre Ver documento y guarda una copia.",[
            ["Registra en el respaldo", "Folio de la nota, folio de la boleta original, fecha y total."],
            ["Si no aparece confirmación", "Consulta los documentos emitidos antes de volver a enviar."]
        ],"Si la corrección corresponde a un período ya declarado, revisa con contabilidad la rectificación del F29 indicada en el instructivo.","nota-emitida.png",481,391,anularBoletaSii),
        pasoSii("Abre Factura electrónica", "Vuelve al sistema gratuito, con Haiku seleccionado, y abre la opción Factura electrónica dentro de Emisión de DTE.",[
            ["Ruta", "Servicios online → Factura electrónica → Sistema gratuito → Emisión de DTE → Factura electrónica."],
            ["Tipo de factura", "Este ejemplo usa factura afecta. Si la operación es exenta, selecciona el documento correspondiente."]
        ],"","menu-factura.png",1264,635,emitirFacturaSii),
        pasoSii("Completa los datos del comprador", "Ingresa primero el RUT de la empresa compradora. Si el SII autocompleta sus datos, compáralos con los que te envió el cliente.",[
            ["RUT del comprador", "Escribe el RUT de la empresa que recibirá la factura, con su dígito verificador."],
            ["Razón social", "Es el nombre legal de la empresa compradora. Confirma el que te entregó el cliente."],
            ["Dirección, comuna y ciudad", "Usa el domicilio de facturación que indicó la empresa. Si el SII ofrece varias direcciones, confirma cuál corresponde."],
            ["Giro", "Es la actividad comercial de la empresa compradora. Pídelo con los datos de facturación y verifica el giro que carga el SII."],
            ["Tipo de Compra", "Es una clasificación sugerida para el Registro de Compras del cliente. Confírmala si el cliente solicita una distinta."],
            ["Contacto", "Campo opcional para el nombre o correo de la persona de contacto. Confirma a qué correo debes enviar la factura."],
            ["RUT solicita", "Es el RUT personal de quien pide la factura a nombre de la empresa. Si el formulario lo requiere, pídeselo a esa persona."]
        ],"Antes de seguir, revisa también la fecha de emisión, el tipo de venta y la forma de pago de la operación.","comprador-factura.png",1128,278,formularioFacturaSence),
        pasoSii("Ingresa el Full Day y sus valores", "Usa el mismo Full Day de $120.000 de la nota de crédito. Este ejemplo supone una sola línea afecta a IVA, sin descuentos.",[
            ["Nombre Producto y cantidad", "Completa una fila con «Full Day» y cantidad 1 si es un solo servicio. Las filas corresponden a servicios facturados."],
            ["Precio unitario neto", "Ingresa 100840, sin puntos, si coincide con el neto original."],
            ["Resultado que debes verificar", "Neto $100.840 + IVA $19.160 = $120.000 total."],
            ["Forma de pago", "En el selector, elige «Contado» si ya recibiste todo el pago. Si queda saldo, elige «Crédito». El medio de pago específico es opcional."],
            ["Dos pagos del mismo Full Day", "En el SII, factura un Full Day. En Haku, registra dos abonos, $60.000 con tarjeta y $60.000 por transferencia, con sus comprobantes."]
        ],"Pulsa «Validar y visualizar» y verifica que la factura muestre el Full Day y un total de $120.000.","detalle-factura.png",1128,455,formularioFacturaSence),
        pasoSii("Valida la factura antes de firmar", "Pulsa Validar y visualizar. Revisa el documento completo antes de seleccionar Firmar y enviar.",[
            ["Comprador y servicio", "RUT, razón social, giro, domicilio, fechas y detalle."],
            ["Importes", "Neto, IVA y total. Si usas una referencia, verifica que corresponda al receptor."]
        ],"Si reemplaza una boleta, verifica que corresponda a la misma operación y al mismo pago antes de firmar.","previa-factura.png",870,624,emitirFacturaSii),
        pasoSii("Firma y verifica el envío", "Selecciona Firmar y enviar y completa la firma con el usuario autorizado. Comprueba el mensaje de confirmación.",[
            ["Pantalla de firma", "Usa el certificado digital si el portal lo solicita."],
            ["Resultado", "Confirma que el documento quedó firmado y enviado. Abre Ver documento."]
        ],"","factura-firmada.png",872,194,emitirFacturaSii),
        pasoSii("Guarda y comparte el PDF", "Desde Ver documento, abre la representación de la factura y guárdala como PDF o imprímela si corresponde.",[
            ["Para el cliente", "Envía la copia al correo de facturación acordado."],
            ["Para el respaldo", "Asocia el folio y PDF de la factura a la reserva. Si reemplaza una boleta, guarda ambos folios y la nota de crédito."]
        ],"En el respaldo de la reserva, conserva el medio de pago que se usó realmente.","pdf-factura.png",1221,878,emitirFacturaSii),
        pasoSii("Las dos opciones de nota de crédito", "Este recorte del primer tutorial muestra el menú que explica Guadalupe. Para la boleta de ventas, la guía oficial indica la opción en blanco.",[
            ["Opción superior", "Para un DTE recuperable del portal de facturación, como la factura que usa el tutorial."],
            ["Opción inferior", "Para seguir el flujo de anulación de boleta que se documenta en esta guía."]
        ],"","opciones-nota.png",920,177,anularBoletaSii),
        pasoSii("Así se ve la referencia de la boleta", "El segundo tutorial muestra el área donde se indican el tipo de documento, el folio y el motivo de referencia.",[
            ["Antes de firmar", "Compara estos datos con los de la boleta que vas a anular."],
            ["Si Haiku solo emite boletas", "El SII ofrece otra ruta en Servicios online → Boleta de ventas y servicios electrónica → Emitir nota de crédito electrónica."]
        ],"En la ruta para emisores solo de boletas cambia el formulario. Antes de reemplazarla por una factura, verifica la habilitación para facturar.","referencia-tutorial.png",666,246,anularBoletaSii)
    ];
    const guias={
        'sii-completa':{grupo:'sii',nombre:'Anular boleta y emitir factura',resumen:'Flujo completo con el ejemplo Full Day',fuente:'Instructivos del SII',pasos:pasosSii.slice(0,21)},
        'sii-nota':{grupo:'sii',nombre:'Nota de crédito electrónica',resumen:'Anular la boleta original',fuente:'Instructivos del SII',pasos:pasosSii.slice(0,15)},
        'sii-factura':{grupo:'sii',nombre:'Factura electrónica',resumen:'Completar, firmar y guardar la factura',fuente:'Instructivos del SII',pasos:pasosSii.slice(1,6).concat(pasosSii.slice(15,21))},
        'sii-referencias':{grupo:'sii',nombre:'Videos y capturas de referencia',resumen:'Tutoriales de Guadalupe y capturas del SII',fuente:'Instructivos del SII',pasos:pasosSii.slice(21)},
        'manager-boleta':{grupo:'manager',nombre:'Ingresar boleta de alojamiento',resumen:'Folio, cabaña y pagos',fuente:'Procedimiento de recepción',pasos:boletaManager},
        'manager-airbnb':{grupo:'manager',nombre:'Cuadrar pago Airbnb',resumen:'Boleta, abono y diferencia',fuente:'Procedimiento de recepción',pasos:airbnbManager},
        'manager-transferencia':{grupo:'manager',nombre:'Agregar transferencia',resumen:'Comprobante nuevo · ARE + ABB$',pasos:transferencia(false)},
        'manager-transferencia-existente':{grupo:'manager',nombre:'Transferencia en fecha ya creada',resumen:'Continuar el comprobante del día',pasos:transferencia(true)},
        'manager-webpay-credito':{grupo:'manager',nombre:'Agregar pago WebPay crédito',resumen:'TXC + AC+P',pasos:webpay('crédito')},
        'manager-webpay-debito':{grupo:'manager',nombre:'Agregar pago WebPay débito',resumen:'TXC + AC+P',pasos:webpay('débito')},
        'manager-booking':{grupo:'manager',nombre:'Agregar pago Booking',resumen:'Cobro de tarjeta · TCR + AC+B',pasos:booking()},
        'manager-virtual':{grupo:'manager',nombre:'Cargo virtual',resumen:'TCR + AC+P',pasos:booking(true)},
        'manager-checkin-credito':{grupo:'manager',nombre:'Saldo al check-in · crédito',resumen:'Segundo 50% · BOVE + TCR',pasos:checkin('crédito')},
        'manager-checkin-debito':{grupo:'manager',nombre:'Saldo al check-in · débito',resumen:'Segundo 50% · BOVE + RECO',pasos:checkin('débito')},
        'manager-checkin-efectivo':{grupo:'manager',nombre:'Saldo al check-in · efectivo',resumen:'Segundo pago · BOVE + EFE8',pasos:saldoEfectivo},
        'manager-futuro':{grupo:'manager',nombre:'Pago directo para reserva futura',resumen:'Crédito o débito · TXC + AC+P',pasos:webpay(null,true)},
        'manager-efectivo':{grupo:'manager',nombre:'Otros pagos de alojamiento en efectivo',resumen:'Consultar con administración',pasos:[paso('Aclarar el ingreso en efectivo',[
            'Para el segundo pago de una reserva, abre Saldo al check-in · efectivo en las opciones.',
            'Para otros ingresos de alojamiento en efectivo, confirma con administración qué regla corresponde aplicar.'
        ],[],conflictoEfectivo)]},
        'reserva-completa':{grupo:'reservas',nombre:'Procesar una reserva completa',resumen:'Del correo inicial a la confirmación',pasos:[]},
        'reserva-proyecto':{grupo:'reservas',nombre:'Crear reserva en Proyecto H',resumen:'Prepararla y confirmarla en Haku',fuente:'Ayuda de Proyecto H',pasos:[
            paso('Preparar la reserva en Haku',[
                'En Acciones rápidas pulsa Preparar reserva y escribe los datos de la estadía.',
                'Indica titular, cabaña, fechas, adultos, niños, mascotas y un contacto. Para Full Day, usa la misma fecha de entrada y salida.'
            ]),
            paso('Revisar y confirmar la reserva',[
                'Comprueba en la vista previa el titular, la cabaña, las fechas, la cantidad de huéspedes y la tarifa.',
                'Confirma la creación y verifica que la reserva aparezca en el calendario de Proyecto H.'
            ])
        ]},
        'reserva-libro':{grupo:'reservas',nombre:'Registrar datos en el Libro',resumen:'Huésped, estadía, solicitudes y color',pasos:[correoInicial,libro]},
        'reserva-correo':{grupo:'reservas',nombre:'Enviar correo de pre-reserva',resumen:'Destinatario, plantilla y adjuntos',pasos:[correoPrereserva]},
        ...Object.fromEntries(Object.entries(medios).map(([id,m])=>['reserva-'+id,{grupo:'reservas',nombre:'Procesar pago '+m.nombre,resumen:'Verificación y registro en el Libro',pasos:m.pasos}])),
        'reserva-cloudbeds':{grupo:'reservas',nombre:'Subir pago a Cloudbeds',resumen:'Folio → Añadir pago',pasos:cloudbeds},
        'reserva-tarjeta':{grupo:'reservas',nombre:'Imprimir tarjeta de registro',resumen:'Desde la reserva Cloudbeds',pasos:[tarjeta]},
        'reserva-confirmar':{grupo:'reservas',nombre:'Enviar confirmación o acuse',resumen:'Elegir el mensaje según el pago',pasos:[paso('Elegir el mensaje correcto',[
            'WebPay pendiente de validación: Acuse de recibo WebPay.',
            'Transferencia, Booking o Airbnb con comprobante: Confirmación de pago.',
            'Usa la plantilla general, personaliza los datos y adjunta políticas, normativas y contrato de mascotas.',
            'Verifica etiquetas; retira de Recibidos sólo las reservas pagadas y confirmadas.'
        ])]},
        'pago-proyecto':{grupo:'pagos',nombre:'Registrar pago en Proyecto H',resumen:'Abono, comprobante y saldo',fuente:'Ayuda de Proyecto H',pasos:[
            paso('Identificar la reserva y el pago',[
                'Abre la reserva y comprueba titular, cabaña y fechas. Usa el ID si hay coincidencias de nombre.',
                'Verifica el monto recibido y revisa los abonos de la reserva para evitar duplicar el comprobante.'
            ]),
            paso('Registrar el abono en Haku',[
                'Escribe «Haku, ingresa este pago» e incluye el titular, la cabaña, la fecha, el monto, el medio y la referencia. Adjunta el comprobante si lo tienes.',
                'Revisa que la vista previa corresponda a la reserva y al importe recibido. Confirma el registro y comprueba el nuevo saldo.'
            ])
        ]},
        ...Object.fromEntries(Object.entries(medios).map(([id,m])=>['pago-'+id,{grupo:'pagos',nombre:m.nombre,resumen:'Verificación y registro en el Libro',pasos:m.pasos}])),
        'pago-cloudbeds':{grupo:'pagos',nombre:'Registrar pago en Cloudbeds',resumen:'Folio → Añadir pago',pasos:cloudbeds}
    };
    const grupos={manager:{nombre:'Ingresos Manager',descripcion:'Elige qué necesitas hacer en Manager.'},
        reservas:{nombre:'Proceso de reservas',descripcion:'Sigue el proceso completo o elige una etapa.'},
        pagos:{nombre:'Recibir pago',descripcion:'Elige dónde registrar el pago o revisa los pasos para cada medio.'},
        sii:{nombre:'SII · Nota de crédito y factura',descripcion:'Elige un procedimiento.'}};
    // Capturas recortadas y aplanadas: sólo controles; nunca los originales con datos de huéspedes.
    const raizImagenes=root.document?.currentScript?.src?new URL('../assets/guias/',root.document.currentScript.src).href:'assets/guias/';
    const captura=(archivo,titulo,alt,ancho,alto)=>({archivo,titulo,alt,ancho,alto});
    const tamanosFotosManager={
        'm1-30':[761,535],
        'm1-38':[762,537],
        'm1-39':[755,554],
        'm1-27':[299,165],
        'm1-31':[757,553],
        'm1-32':[757,552],
        'm1-42':[757,553],
        'm1-35':[755,553],
        'm1-41':[756,552],
        'm1-45':[755,554],
        'm1-15':[718,295],
        'm3-02':[675,491],
        'm1-17':[445,151],
        'm1-03':[862,664],
        'm3-01':[859,660],
        'm1-29':[780,514],
        'm3-60':[783,666],
        'm3-61':[624,579],
        'm3-62':[623,578],
        'm3-63':[622,576],
        'm3-64':[621,536],
        'm3-65':[782,667],
        'm3-66':[783,384],
        'm3-67':[439,279],
        'm3-68':[662,309],
        'm3-69':[758,540],
        'm3-70':[759,556],
        'm3-71':[759,558],
    };
    function recorte(id,titulo,ancho,alto,foto,x,y){
        const [anchoFoto,altoFoto]=tamanosFotosManager[foto];
        return {clave:'recortes/'+id,titulo,alt:titulo,ancho,alto,
            completa:{clave:'fotos/'+foto,alt:'Captura completa · '+titulo,ancho:anchoFoto,alto:altoFoto,area:[x,y,ancho,alto]}};
    }
    const recortesManager={
        'ingresar':recorte('ingresar','Botón Ingresar',69,24,'m1-30',25,29),
        'glosa-transferencia':recorte('glosa-transferencia','Glosa de transferencia',480,26,'m1-30',7,104),
        'glosa-webpay':recorte('glosa-webpay','Glosa de WebPay',480,26,'m1-38',7,104),
        'glosa-cabecera':recorte('glosa-cabecera','Campo Glosa del comprobante · ejemplo WebPay',480,26,'m1-38',7,104),
        'glosa-documento':recorte('glosa-documento','Glosa del documento TXC',472,27,'m1-39',0,320),
        'tipo-i':recorte('tipo-i','Comprobante tipo I',243,27,'m1-30',498,58),
        'tipo-t':recorte('tipo-t','Comprobante tipo T',243,27,'m1-38',498,59),
        'filtro-i':recorte('filtro-i','Filtro de comprobantes tipo I',228,32,'m1-27',29,92),
        'are':recorte('are','Tipo de documento ARE',232,26,'m1-31',0,56),
        'abb':recorte('abb','Tipo de documento ABB$',232,26,'m1-32',0,56),
        'txc':recorte('txc','Tipo de documento TXC',232,26,'m1-39',0,56),
        'tcr':recorte('tcr','Tipo de documento TCR',232,26,'m1-42',0,56),
        'reco':recorte('reco','Tipo de documento RECO',232,26,'m1-35',0,56),
        'acb':recorte('acb','Tipo de documento AC+B',232,26,'m1-41',0,56),
        'acp':recorte('acp','Tipo de documento AC+P',232,26,'m1-45',0,56),
        'cancelar-varios':recorte('cancelar-varios','Cancelar varios en el BOVE',216,30,'m1-15',12,29),
        'detalle-pago':recorte('detalle-pago','Botón Detalle de Pago',264,31,'m3-02',12,28),
        'rut':recorte('rut','Campo RUT del cliente',196,28,'m1-17',10,62),
        'ruta-comprobantes':recorte('ruta-comprobantes','Finanzas → Comprobantes',390,28,'m1-03',106,321),
        'ruta-caja':recorte('ruta-caja','Menú de Ventas → Impresiones en Caja',161,30,'m3-01',178,287),
        'ingresar-t':recorte('ingresar-t','Botón Ingresar en comprobante T',69,24,'m1-38',25,29),
        'ingresar-bove':recorte('ingresar-bove','Botón Ingresar en Detalles de pago',68,26,'m1-15',16,30),
        'lista-comprobantes':recorte('lista-comprobantes','Lista de comprobantes de la fecha',264,29,'m1-29',0,0),
        'otro-are':recorte('otro-are','Botón Otro en el abono ARE',65,28,'m1-31',440,25),
        'otro-tcr':recorte('otro-tcr','Botón Otro en el cobro TCR',65,28,'m1-42',440,25),
        'cuadrar-abb':recorte('cuadrar-abb','Botón Cuadrar en ABB$',89,27,'m1-32',159,515),
        'cuadrar-acp':recorte('cuadrar-acp','Botón Cuadrar en AC+P',89,27,'m1-45',159,516),
        'cuadrar-acb':recorte('cuadrar-acb','Botón Cuadrar en AC+B',89,27,'m1-41',159,515),
        'cuadrar-reco':recorte('cuadrar-reco','Botón Cuadrar en RECO',89,27,'m1-35',159,516),
        'cuadrar-tcr':recorte('cuadrar-tcr','Botón Cuadrar en TCR',89,27,'m1-42',159,516),
        'glosa-are':recorte('glosa-are','Glosa del abono ARE',472,27,'m1-31',0,318),
        'glosa-tcr':recorte('glosa-tcr','Glosa del cobro TCR',472,27,'m1-42',0,318),
        'glosa-reco':recorte('glosa-reco','Glosa del saldo RECO',472,27,'m1-35',0,318),
        'boleta-ruta':recorte('boleta-ruta','Manager → Ventas → Boleta de Venta',203,21,'m3-60',400,420),
        'boleta-folio':recorte('boleta-folio','Campo BOV N.º de la boleta',174,24,'m3-61',25,76),
        'boleta-tipo-venta':recorte('boleta-tipo-venta','Tipo Venta · VENTA CABAÑA',196,25,'m3-61',398,75),
        'boleta-cliente':recorte('boleta-cliente','Campo Cliente para ingresar el RUT',173,24,'m3-62',24,99),
        'boleta-cliente-nuevo':recorte('boleta-cliente-nuevo','Ventana Cliente nuevo',199,28,'m3-62',229,207),
        'boleta-forma-pago':recorte('boleta-forma-pago','Campo Forma de Pago de la boleta',276,25,'m3-63',130,485),
        'boleta-glosa-pago':recorte('boleta-glosa-pago','Campo Glosa Pago de la boleta',275,25,'m3-63',131,509),
        'boleta-codigo':recorte('boleta-codigo','Código en Detalle de Boleta de Venta',220,25,'m3-64',19,68),
        'boleta-imprimir':recorte('boleta-imprimir','Imprimir en Detalle de Boleta de Venta',73,23,'m3-64',331,29),
        'boleta-detalles-pago':recorte('boleta-detalles-pago','Detalles de pago en Boleta de Venta',104,25,'m3-65',31,542),
        'boleta-cancelar-varios':recorte('boleta-cancelar-varios','Cancelar varios en Detalle de pagos',112,26,'m3-65',94,93),
        'boleta-seleccion':recorte('boleta-seleccion','Documento E-BOV en la lista de Cancelar varios',102,36,'m3-66',149,115),
        'airbnb-total-cloudbeds':recorte('airbnb-total-cloudbeds','Total general en la ficha de Cloudbeds',128,37,'m3-67',9,151),
        'airbnb-ruta-abonos':recorte('airbnb-ruta-abonos','Santander · Saldos y movimientos',194,28,'m3-68',384,132),
        'airbnb-comprobante-p':recorte('airbnb-comprobante-p','Comprobante de medios de pago tipo P',242,25,'m3-69',492,60),
        'airbnb-cuadre':recorte('airbnb-cuadre','Totales Debe y Haber del comprobante P',231,28,'m3-69',504,460),
        'airbnb-are':recorte('airbnb-are','Tipo documento ARE del abono de Airbnb',410,25,'m3-70',1,56),
        'airbnb-anp':recorte('airbnb-anp','Tipo documento ANP de la diferencia de Airbnb',417,25,'m3-71',0,57),
    };
    const fotosTerminal=[
        captura('terminal-tarjetas.jpg','1 · Tarjetas','Terminal Transbank: opción VISA-MC-AMEX-DINERS.',480,540),
        captura('terminal-hotel.jpg','2 · Hotel','Terminal Transbank: opción 2 Hotel.',480,550),
        captura('terminal-checkin-checkout.jpg','3 · Check-in','Menú Hotel: opción 1 Check-in y opción 3 Check-out.',480,550),
        captura('terminal-monto.jpg','4 · Monto','Terminal: pantalla Ingrese monto, antes de introducir el importe.',480,550)
    ];
    const apoyos={
        'Verificar la transferencia en el banco':[captura('santander-movimientos.png','Saldos y movimientos','Santander: Cuentas corrientes → Saldos y movimientos.',662,309)],
        'Abrir Añadir pago en Cloudbeds':[captura('cloudbeds-anadir-pago.png','Añadir pago','Cloudbeds: pestaña Folio y menú Añadir o reembolsar pago → Añadir pago.',630,315)],
        'Completar y guardar el pago':[captura('cloudbeds-guardar-pago.png','Campos del pago','Cloudbeds: huésped, habitación, cantidad, método, fecha, notas y Guardar. Datos de ejemplo ocultos.',535,526)],
        'Imprimir la tarjeta de registro':[captura('cloudbeds-tarjeta-registro.png','Tarjeta de registro','Cloudbeds: Acciones → Imprimir tarjetas de registro.',289,452)],
        'Realizar Check-in en el terminal':fotosTerminal,
        'Completar Check-out y recoger vouchers':[{...fotosTerminal[2],titulo:'3 · Check-out'}]
    };
    const etiquetas={
        'manager-boleta':['Ingresar boleta','Folio, cabaña y pagos'],
        'manager-airbnb':['Cuadrar pago Airbnb','Boleta, abono y diferencia'],
        'manager-transferencia':['Transferencia','Comprobante nuevo'],
        'manager-transferencia-existente':['Fecha ya creada','Continuar transferencia'],
        'manager-webpay-credito':['WebPay crédito','TXC + AC+P'],
        'manager-webpay-debito':['WebPay débito','TXC + AC+P'],
        'manager-booking':['Pago Booking','TCR + AC+B'],
        'manager-virtual':['Cargo virtual','TCR + AC+P'],
        'manager-checkin-credito':['Check-in crédito','BOVE + TCR'],
        'manager-checkin-debito':['Check-in débito','BOVE + RECO'],
        'manager-checkin-efectivo':['Check-in efectivo','BOVE + EFE8'],
        'manager-futuro':['Reserva futura','Pago directo'],
        'manager-efectivo':['Otros pagos en efectivo','Consultar con administración'],
        'reserva-libro':['Datos del Libro','Huésped y estadía'],
        'reserva-correo':['Pre-reserva','Correo y adjuntos'],
        'reserva-webpay':['WebPay','Comprobar y anotar'],
        'reserva-transferencia':['Transferencia','Banco y Libro'],
        'reserva-booking':['Booking','Cobro y vouchers'],
        'reserva-airbnb':['Airbnb','Desglose y Libro'],
        'reserva-pos':['Tarjeta recepción','Voucher y Libro'],
        'reserva-efectivo':['Efectivo','Sobre y Libro'],
        'reserva-cloudbeds':['Cloudbeds','Añadir pago'],
        'reserva-tarjeta':['Tarjeta de registro','Imprimir'],
        'reserva-confirmar':['Confirmación o acuse →','']
    };
    const congelar=x=>{if(x&&typeof x==='object'&&!Object.isFrozen(x)){Object.values(x).forEach(congelar);Object.freeze(x);}return x;};
    congelar(guias);congelar(medios);congelar(grupos);congelar(apoyos);congelar(etiquetas);congelar(recortesManager);
    function imagenesDe(p){
        if(p?.imagenSii)return [p.imagenSii];
        if(p?.recortes)return p.recortes.map(([,id])=>recortesManager[id]);
        return Object.hasOwn(apoyos,p?.titulo)?apoyos[p.titulo]:[];
    }
    function cargarImagen(img,ref){
        img.alt=ref.alt;img.width=ref.ancho;img.height=ref.alto;img.decoding='async';
        img.addEventListener('error',()=>{
            img.hidden=true;
            const aviso=root.document.createElement('span');aviso.className='haku-guia__imagen-error';
            aviso.textContent='No se pudo cargar la captura. Puedes continuar con los pasos.';
            img.after(aviso);
        },{once:true});
        img.src=raizImagenes+ref.archivo;
    }
    const capturasPrivadas=new Map();
    const panelHaku=()=>root.document?.getElementById('haiku-asistente-panel');
    function cuentaCapturas(){
        if(root.document?.documentElement.classList.contains('haiku-privacidad-bloqueada'))return null;
        if(!root.haikuTienePermiso?.('huespedes.ver')||!root.haikuTienePermiso?.('pagos.ver'))return null;
        return root.haikuSesion?.auth?.id;
    }
    function ocultarCaptura(entrada){
        if(entrada.url)root.URL.revokeObjectURL(entrada.url);
        entrada.url=null;
        entrada.peticion=null;
        entrada.img.hidden=true;
        entrada.img.removeAttribute('src');
        entrada.aviso.hidden=false;
        entrada.aviso.textContent='Captura de recepción';
    }
    function retirarCapturas(contenedor){
        for(const [img,entrada] of capturasPrivadas){
            if(img.isConnected&&!contenedor?.contains(img))continue;
            ocultarCaptura(entrada);
            capturasPrivadas.delete(img);
        }
    }
    function montarCapturaPrivada(destino,ref){
        const d=root.document,img=d.createElement('img'),aviso=d.createElement('span');
        img.alt=ref.alt;img.width=ref.ancho;img.height=ref.alto;img.decoding='async';img.hidden=true;
        aviso.className='haku-guia__estado-captura';aviso.textContent='Captura de recepción';
        const entrada={img,aviso,ref,url:null,peticion:null};
        img.addEventListener('load',()=>{
            if(!entrada.url||img.getAttribute('src')!==entrada.url)return;
            img.hidden=false;
            aviso.hidden=true;
        });
        img.addEventListener('error',()=>{
            if(!entrada.url)return;
            ocultarCaptura(entrada);
            aviso.textContent='No se pudo mostrar la captura.';
        });
        destino.append(img,aviso);
        capturasPrivadas.set(img,entrada);
        return img;
    }
    async function cargarCapturasPrivadas(contenedor=root.document){
        const cuenta=cuentaCapturas();
        if(!cuenta||panelHaku()?.hidden)return;
        const entradas=[...capturasPrivadas.values()].filter(e=>e.img.isConnected&&contenedor.contains(e.img)&&!e.url&&!e.peticion);
        if(!entradas.length)return;
        const peticion=Symbol();
        for(const entrada of entradas){
            entrada.peticion=peticion;
            entrada.aviso.textContent='Cargando captura…';
        }
        const claves=[...new Set(entradas.map(e=>e.ref.clave))];
        const vigente=e=>e.peticion===peticion&&e.img.isConnected&&cuentaCapturas()===cuenta&&!panelHaku()?.hidden;
        try{
            const {data,error}=await root.haikuSupabase.from('haiku_manager_capturas_v1')
                .select('clave,tipo,contenido').in('clave',claves);
            if(error)throw error;
            const filas=new Map((data||[]).map(fila=>[fila.clave,fila]));
            for(const entrada of entradas){
                if(!vigente(entrada))continue;
                const fila=filas.get(entrada.ref.clave);
                if(!fila||!['image/png','image/jpeg'].includes(fila.tipo)){
                    entrada.aviso.textContent='Captura no disponible.';
                    continue;
                }
                const bytes=Uint8Array.from(root.atob(fila.contenido),caracter=>caracter.charCodeAt(0));
                entrada.url=root.URL.createObjectURL(new Blob([bytes],{type:fila.tipo}));
                entrada.img.src=entrada.url;
            }
        }catch{
            for(const entrada of entradas){
                if(vigente(entrada)&&!entrada.url)entrada.aviso.textContent='No se pudo cargar la captura.';
            }
        }finally{
            for(const entrada of entradas){
                if(entrada.peticion===peticion)entrada.peticion=null;
            }
        }
    }
    function ocultarCapturasManager(){
        for(const entrada of capturasPrivadas.values())ocultarCaptura(entrada);
        root.document?.querySelector('dialog.haku-guia-imagen--manager[open]')?.close();
    }
    function centrarRecorte(vista){
        const marca=vista.querySelector('.haku-guia-imagen__marca:not([hidden])');
        if(!marca)return;
        const caja=vista.getBoundingClientRect(),recorte=marca.getBoundingClientRect();
        vista.scrollLeft+=recorte.left+recorte.width/2-caja.left-vista.clientWidth/2;
        vista.scrollTop+=recorte.top+recorte.height/2-caja.top-vista.clientHeight/2;
    }
    function montarCapturaCompleta(vista,foto){
        const d=root.document,marco=d.createElement('div'),marca=d.createElement('span');
        marco.className='haku-guia-imagen__marco';
        marco.style.setProperty('--guia-ancho-foto',foto.ancho+'px');
        marco.style.setProperty('--guia-proporcion-foto',String(foto.ancho/foto.alto));
        vista.append(marco);
        const img=montarCapturaPrivada(marco,foto);
        const [x,y,ancho,alto]=foto.area;
        marca.className='haku-guia-imagen__marca';
        marca.setAttribute('aria-hidden','true');
        marca.hidden=true;
        marca.style.left=x/foto.ancho*100+'%';
        marca.style.top=y/foto.alto*100+'%';
        marca.style.width=ancho/foto.ancho*100+'%';
        marca.style.height=alto/foto.alto*100+'%';
        marco.append(marca);
        img.addEventListener('load',()=>{
            marca.hidden=img.hidden||img.naturalWidth!==foto.ancho||img.naturalHeight!==foto.alto;
            if(!marca.hidden&&vista.classList.contains('haku-guia-imagen__vista--real'))centrarRecorte(vista);
        });
    }
    function arrastrarCaptura(vista){
        let inicio;
        vista.addEventListener('pointerdown',e=>{
            if(e.pointerType!=='mouse'||e.button!==0||!vista.classList.contains('haku-guia-imagen__vista--real'))return;
            inicio={x:e.clientX+vista.scrollLeft,y:e.clientY+vista.scrollTop};
            vista.setPointerCapture(e.pointerId);
            vista.classList.add('haku-guia-imagen__vista--arrastre');
            e.preventDefault();
        });
        vista.addEventListener('pointermove',e=>{
            if(inicio)vista.scrollTo(inicio.x-e.clientX,inicio.y-e.clientY);
        });
        vista.addEventListener('lostpointercapture',()=>{
            inicio=null;
            vista.classList.remove('haku-guia-imagen__vista--arrastre');
        });
    }
    function ampliarImagen(imagenes,indice,origen){
        const d=root.document,dialog=d.createElement('dialog');dialog.className='haku-guia-imagen';
        const esManager=Boolean(imagenes[indice].completa);
        const esSii=Boolean(imagenes[indice].zoom);
        if(esManager)dialog.classList.add('haku-guia-imagen--manager');
        if(esSii){
            dialog.classList.add('haku-guia-imagen--sii');
            dialog.style.setProperty('--guia-captura-ancho',imagenes[indice].ancho+'px');
        }
        dialog.setAttribute('aria-label','Captura del manual');dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');
        const head=d.createElement('header'),titulo=d.createElement('strong'),cerrar=d.createElement('button');
        cerrar.type='button';cerrar.textContent='Cerrar';cerrar.addEventListener('click',()=>dialog.close());
        head.append(titulo);const vista=d.createElement('div');vista.className='haku-guia-imagen__vista';
        if(esManager||esSii){
            const tamano=d.createElement('button');
            const rotulo=esSii?'Acercar':'Tamaño real';
            tamano.type='button';tamano.textContent=rotulo;tamano.setAttribute('aria-pressed','false');
            tamano.addEventListener('click',()=>{
                const real=vista.classList.toggle('haku-guia-imagen__vista--real');
                tamano.setAttribute('aria-pressed',String(real));
                tamano.textContent=real?'Ajustar':rotulo;
                if(real&&esManager)centrarRecorte(vista);
                else vista.scrollTo(0,0);
            });
            vista.tabIndex=0;
            vista.setAttribute('aria-label',esSii?'Captura desplazable al acercar':'Captura completa con el recorte marcado');
            if(esSii)arrastrarCaptura(vista);
            head.append(tamano);
        }
        head.append(cerrar);
        const nav=d.createElement('nav');nav.setAttribute('aria-label','Capturas del paso');
        const anterior=d.createElement('button'),siguiente=d.createElement('button'),contador=d.createElement('span');
        anterior.type=siguiente.type='button';anterior.textContent='Anterior';siguiente.textContent='Siguiente';
        const mostrar=()=>{
            const ref=imagenes[indice];titulo.textContent=ref.titulo;vista.replaceChildren();
            if(esManager){
                montarCapturaCompleta(vista,ref.completa);
                void cargarCapturasPrivadas(vista);
            }else{
                const img=d.createElement('img');cargarImagen(img,ref);vista.append(img);
            }
            contador.textContent=`${indice+1} de ${imagenes.length}`;contador.setAttribute('aria-live','polite');
            anterior.disabled=indice===0;siguiente.disabled=indice===imagenes.length-1;
        };
        anterior.addEventListener('click',()=>{indice--;mostrar();});siguiente.addEventListener('click',()=>{indice++;mostrar();});
        dialog.addEventListener('keydown',e=>{
            // Escape pertenece a la captura, no al panel Haku que está debajo.
            if(e.key==='Escape'){e.preventDefault();e.stopPropagation();dialog.close();return;}
            if(e.key==='ArrowLeft'&&indice>0){e.preventDefault();indice--;mostrar();}
            if(e.key==='ArrowRight'&&indice<imagenes.length-1){e.preventDefault();indice++;mostrar();}
        });
        nav.append(anterior,contador,siguiente);nav.hidden=imagenes.length<2;
        dialog.append(head,vista,nav);
        if(esSii){
            const fuente=d.createElement('a');
            fuente.className='haku-guia-imagen__fuente';
            fuente.href=imagenes[indice].fuente;
            fuente.target='_blank';fuente.rel='noopener noreferrer';
            fuente.textContent='Consultar la fuente oficial';
            dialog.append(fuente);
        }
        dialog.addEventListener('close',()=>{
            if(esManager)retirarCapturas(dialog);
            dialog.remove();
            if(origen.isConnected)origen.focus({preventScroll:true});
        },{once:true});
        d.body.append(dialog);mostrar();dialog.showModal();cerrar.focus({preventScroll:true});
    }
    function pasosDe(id,medio){
        if(!Object.hasOwn(guias,id))return [];
        if(id!=='reserva-completa')return guias[id].pasos;
        const elegir={titulo:'Elegir el medio de pago',items:['Selecciona cómo se paga esta reserva para continuar con sus pasos.'],datos:[],
            opciones:Object.entries(medios).map(([id,m])=>({id,nombre:m.nombre}))};
        return [correoInicial,libro,correoPrereserva,elegir,...(Object.hasOwn(medios,medio)?[
            ...medios[medio].pasos,...cloudbeds,tarjeta,confirmarCorreo(medio==='webpay')]:[])];
    }
    function estadoValido(estado={}){
        const grupo=Object.hasOwn(grupos,estado.grupo)?estado.grupo:'manager';
        const id=Object.hasOwn(guias,estado.id)&&guias[estado.id].grupo===grupo?estado.id:'';
        const medio=Object.hasOwn(medios,estado.medio)?estado.medio:'';
        const pasos=pasosDe(id,medio),indice=Number(estado.indice);
        const limite=id==='reserva-completa'&&!medio?pasos.length-1:pasos.length;
        return {grupo,id,medio,indice:Number.isInteger(indice)?Math.max(0,Math.min(indice,limite)):0};
    }
    function renderizar(card,estado,enfocar=false){
        const d=root.document,s=estadoValido(estado),g=grupos[s.grupo],guia=guias[s.id],pasos=pasosDe(s.id,s.medio);
        retirarCapturas(card);
        card.className='haku-guia-operativa';card.dataset.hakuGuiaGrupo=s.grupo;card.dataset.hakuGuiaId=s.id;
        card.dataset.hakuGuiaPaso=String(s.indice);card.dataset.hakuGuiaMedio=s.medio;card.replaceChildren();
        const nodo=(padre,tag,clase,texto)=>{const el=d.createElement(tag);el.className=clase;if(texto)el.textContent=texto;padre.appendChild(el);return el;};
        const cambiar=parche=>{renderizar(card,{...s,...parche},true);root.HAIKU_ASISTENTE_HISTORIAL_V1?.guardar?.();};
        const boton=(padre,texto,accion,clase='')=>{const b=nodo(padre,'button',clase,texto);b.type='button';b.addEventListener('click',accion);return b;};
        const head=nodo(card,'header','haku-guia__cabecera'),meta=nodo(head,'div','haku-guia__meta');
        if(guia){
            const volver=boton(meta,'← '+g.nombre,()=>cambiar({id:'',indice:0,medio:''}),'haku-guia__volver');
            volver.setAttribute('aria-label','← Opciones');
        }else nodo(meta,'span','haku-guia__etiqueta','ACCIONES RÁPIDAS');
        const progreso=guia?(s.indice>=pasos.length?'Completada':`${s.indice+1}${s.id==='reserva-completa'&&!s.medio?'':` de ${pasos.length}`}`):'GUÍA';
        const progresoEl=nodo(meta,'span','haku-guia__progreso',progreso);
        if(guia)progresoEl.setAttribute('aria-label','Paso '+progreso);
        const titulo=nodo(head,'h3','haku-guia__titulo',guia?.nombre||g.nombre);titulo.tabIndex=-1;
        if(!guia){
            if(s.grupo==='reservas'){
                const completa=boton(card,'Procesar reserva completa',()=>cambiar({id:'reserva-completa',indice:0,medio:''}),'haku-guia__principal haku-guia__completa');
                completa.setAttribute('aria-label',guias['reserva-completa'].nombre);
            }
            nodo(card,'p','haku-guia__intro',s.grupo==='reservas'?'O elige una etapa':g.descripcion);
            const menu=nodo(card,'div','haku-guia__opciones');
            const ids=Object.keys(guias).filter(id=>guias[id].grupo===s.grupo&&id!=='reserva-completa');
            for(const id of ids){
                const x=guias[id],[nombre,resumen]=etiquetas[id]||[x.nombre,x.resumen];
                const b=boton(menu,'',()=>cambiar({id,indice:0,medio:''}),'haku-guia__opcion');
                b.setAttribute('aria-label',x.nombre);nodo(b,'span','',nombre);if(resumen)nodo(b,'small','',resumen);
                if(id==='reserva-confirmar')b.classList.add('haku-guia__opcion--cierre');
            }
        }else{
            const cuerpo=nodo(card,'div','haku-guia__cuerpo');
            if(s.indice>=pasos.length){
                nodo(cuerpo,'strong','haku-guia__fin','Fin de la guía');
                nodo(cuerpo,'p','',s.grupo==='sii'?'Consulta el resultado del trámite y el PDF en el SII.':'Estos pasos son una guía. No confirman que el pago o la reserva hayan sido registrados.');
                boton(cuerpo,'Volver a los pasos',()=>cambiar({indice:0}),'haku-guia__principal');
            }else{
                const p=pasos[s.indice];
                if(s.grupo==='sii'&&pasos.length>2){
                    const control=nodo(cuerpo,'label','haku-guia__indice','Ir al paso');
                    const selector=nodo(control,'select','');
                    pasos.forEach((valor,indice)=>{
                        nodo(selector,'option','',`${indice+1}. ${valor.titulo}`).value=String(indice);
                    });
                    selector.value=String(s.indice);
                    selector.addEventListener('change',()=>cambiar({indice:Number(selector.value)}));
                }
                const recortes=new Map(p.recortes);
                const principal=p.recortes?.find(([clave])=>typeof clave==='string')?.[0];
                const agregarRecorte=(padre,clave)=>{
                    const ref=recortesManager[recortes.get(clave)];
                    const miniatura=typeof clave==='number'||clave===principal;
                    const b=boton(padre,miniatura?'':'Ver',()=>ampliarImagen([ref],0,b),
                        miniatura?'haku-guia__recorte':'haku-guia__ver-recorte');
                    b.setAttribute('aria-label',(miniatura?'Ampliar captura: ':'Ver captura: ')+ref.titulo);
                    b.setAttribute('aria-haspopup','dialog');
                    if(miniatura){
                        montarCapturaPrivada(b,ref);
                        const accion=nodo(b,'span','haku-guia__recorte-accion');
                        nodo(accion,'span','haku-guia__recorte-texto','Ampliar');
                    }
                };
                nodo(cuerpo,'h4','haku-guia__paso-titulo',p.titulo);
                if(p.items?.length){
                    const lista=nodo(cuerpo,'ol','haku-guia__instrucciones');
                    p.items.forEach((texto,indice)=>{
                        const li=nodo(lista,'li','',texto);
                        if(recortes.has(indice))agregarRecorte(li,indice);
                    });
                }
                if(p.datos?.length){
                    const dl=nodo(cuerpo,'dl','haku-guia__datos');
                    for(const [campo,texto,nota] of p.datos){
                        if(s.grupo!=='manager'){
                            nodo(dl,'dt','',campo);nodo(dl,'dd','',texto);
                            continue;
                        }
                        const fila=nodo(dl,'div','haku-guia__campo');
                        nodo(fila,'dt','',campo);
                        const valor=nodo(fila,'dd','haku-guia__valor');
                        nodo(valor,'span','',texto);
                        if(recortes.has(campo)){
                            const destino=campo===principal?nodo(fila,'dd','haku-guia__apoyo'):valor;
                            agregarRecorte(destino,campo);
                        }
                        if(nota)nodo(nodo(fila,'dd','haku-guia__apoyo'),'small','haku-guia__nota-campo',nota);
                    }
                }
                if(p.nota)nodo(cuerpo,'p','haku-guia__nota',p.nota);
                const imagenes=s.grupo==='manager'?[]:imagenesDe(p);
                if(imagenes.length){
                    const galeria=nodo(cuerpo,'div','haku-guia__capturas'+(imagenes.length>1?' haku-guia__capturas--varias':''));
                    imagenes.forEach((ref,index)=>{
                        const b=boton(galeria,'',()=>ampliarImagen(imagenes,index,b),'haku-guia__captura');
                        b.setAttribute('aria-label','Ampliar captura: '+ref.titulo);b.setAttribute('aria-haspopup','dialog');
                        const img=nodo(b,'img','');img.loading='lazy';cargarImagen(img,ref);
                        if(imagenes.length>1)nodo(b,'span','',ref.titulo);
                    });
                    nodo(cuerpo,'small','haku-guia__capturas-ayuda',s.grupo==='sii'?'Pulsa la captura para ampliar':'Capturas del manual · pulsa para ampliar');
                }
                if(s.id==='sii-referencias'){
                    const lista=nodo(cuerpo,'ul','haku-guia__tutoriales');
                    const videos=['https://youtu.be/44vpJjszWvc','https://youtu.be/EZNIhkiDSjk'];
                    videos.forEach((url,indice)=>{
                        const enlace=nodo(nodo(lista,'li',''),'a','','Tutorial '+(indice+1)+' de Guadalupe');
                        enlace.href=url;enlace.target='_blank';enlace.rel='noopener noreferrer';
                    });
                }
                if(p.opciones){
                    const opciones=nodo(cuerpo,'div','haku-guia__medios');
                    for(const o of p.opciones)boton(opciones,o.nombre,()=>cambiar({medio:o.id,indice:s.indice+1}));
                }
                const nav=nodo(card,'nav','haku-guia__navegacion');nav.setAttribute('aria-label','Pasos de la guía');
                const atras=boton(nav,'Anterior',()=>cambiar({indice:s.indice-1}));atras.disabled=s.indice===0;
                if(!p.opciones)boton(nav,s.indice===pasos.length-1?'Terminar guía':'Siguiente',()=>cambiar({indice:s.indice+1}),'haku-guia__principal');
            }
        }
        nodo(card,'small','haku-guia__fuente',guia?.fuente||'Manual · '+g.nombre).title=guia?.fuente||fuentes[s.grupo];
        if(s.grupo==='manager')void cargarCapturasPrivadas(card);
        if(enfocar){titulo.focus({preventScroll:true});card.scrollIntoView({block:'start',behavior:'auto'});}
        return card;
    }
    function mostrar(grupo){
        if(!Object.hasOwn(grupos,grupo))return null;
        const mensajes=root.document?.getElementById('haiku-asistente-mensajes');if(!mensajes)return null;
        // Recupera la misma guía y su paso durante la sesión, sin llenar el chat de copias.
        let card=[...mensajes.querySelectorAll('.haku-guia-operativa')].find(c=>c.dataset.hakuGuiaGrupo===grupo);
        if(!card){card=root.document.createElement('article');mensajes.appendChild(card);renderizar(card,{grupo},true);}
        else{renderizar(card,{grupo,id:card.dataset.hakuGuiaId,indice:card.dataset.hakuGuiaPaso,medio:card.dataset.hakuGuiaMedio},true);}
        root.HAIKU_ASISTENTE_HISTORIAL_V1?.guardar?.();return card;
    }
    function abrirCapturaManager(id){
        if(!Object.hasOwn(recortesManager,id)||!cuentaCapturas()||panelHaku()?.hidden)return false;
        const card=mostrar('manager');
        if(!card)return false;
        ampliarImagen([recortesManager[id]],0,card.querySelector('.haku-guia__titulo'));
        return true;
    }
    function restaurar(contenedor){
        for(const card of contenedor?.querySelectorAll('.haku-guia-operativa')||[]){
            if(!Object.hasOwn(grupos,card.dataset.hakuGuiaGrupo)){card.remove();continue;}
            renderizar(card,{grupo:card.dataset.hakuGuiaGrupo,id:card.dataset.hakuGuiaId,indice:card.dataset.hakuGuiaPaso,medio:card.dataset.hakuGuiaMedio});
        }
    }
    root.addEventListener?.('haiku:panel-estado',e=>{
        if(e.detail?.abierto)void cargarCapturasPrivadas();
        else ocultarCapturasManager();
    });
    root.addEventListener?.('haiku:privacidad-cambio',e=>{
        if(e.detail?.bloqueada)ocultarCapturasManager();
        else void cargarCapturasPrivadas();
    });
    root.addEventListener?.('haiku:auth-ready',()=>{
        ocultarCapturasManager();
        void cargarCapturasPrivadas();
    });
    root.haikuSupabase?.auth?.onAuthStateChange?.((evento,sesion)=>{
        if(evento==='SIGNED_OUT'||(evento==='SIGNED_IN'&&sesion?.user?.id!==root.haikuSesion?.auth?.id))ocultarCapturasManager();
    });
    const mensajesGuia=root.document?.getElementById('haiku-asistente-mensajes');
    if(mensajesGuia&&root.MutationObserver)new root.MutationObserver(()=>retirarCapturas()).observe(mensajesGuia,{childList:true});
    const api=Object.freeze({guias,grupos,pasosDe,imagenesDe,estadoValido,mostrar,restaurar,abrirCapturaManager});
    root.HAIKU_GUIAS_OPERATIVAS_V1=api;if(typeof module!=='undefined')module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
