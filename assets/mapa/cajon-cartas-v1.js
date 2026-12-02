// Cartas públicas y referencias gastronómicas revisadas el 2 de diciembre de 2026.
// La información se usa al abrir la ficha. No forma parte del texto para compartir.
const cajonMenus = {
  'la-obra-arrebol': {
    sections: {
      "Para comer": ["Pizza de masa madre", "Empanadas"],
      "Cafetería": ["Tés aromatizados", "Pastelería casera"],
    },
    examples: 'Pizzas de masa madre y empanadas.',
    links: [['Carta publicada por terceros', 'https://es.restaurantguru.com/Restobar-Arrebol-Puente-Alto/menu']],
  },
  'la-obra-tucan': {
    sections: {
      "Entradas": ["Pulpo pequeño al ajillo o al pilpil", "Empanaditas de queso", "Crema de zapallo", "Ceviche mixto de reineta y salmón"],
      "Ensaladas y acompañamientos": ["Palta con palmitos", "Apio con palta", "Papas mayo", "Papas fritas con opción de merkén"],
      "Postres": ["Volcán de chocolate", "Crème brûlée", "Torta tres leches", "Leche asada", "Panqueque con frutos rojos"],
      "Cafetería": ["Espresso", "Café americano", "Capuchino", "Café irlandés"],
    },
    links: [['Carta del restaurante (PDF)', 'https://restaurantyhosteriaeltucan.cl/carta2026.pdf']],
  },
  'node1341928447': {
    sections: {
      "Entradas": ["Camarones al pilpil", "Machas gratinadas", "Carpaccio", "Provoleta"],
      "Carnes": ["Brisket ahumado de la casa", "Plateada Angus de cocción lenta"],
      "Pescados y mariscos": ["Salmón", "Albacora", "Ostiones gratinados"],
      "Postres": ["Torta tres leches", "Panna cotta con frutos rojos", "Cerrito de chocolate"],
    },
    examples: 'Carnes a la leña, pescados, mariscos y pastas, con opciones vegetarianas y veganas.',
    links: [['Carta del restaurante · ES / PT / EN', 'https://casabosque.cl/versiones-de-idiomas-carta/']],
  },
  'node5766961232': {
    sections: {
      "Waffles y dulces": ["Waffle de la casa", "Waffle burbuja con helado", "Brownie de chocolate"],
      "Copas de helado": ["Oreo", "Pistacho", "Ferrero"],
      "Chocolatería": ["Bombones"],
    },
    examples: 'Brownie, preparaciones dulces con chocolate y pastelería.',
    links: [['Carta publicada', 'https://www.casachocolatee.cl/carta/'], ['Sitio actual de Casa Chocolate', 'https://casachocolate.cl/pages/visitanos']],
  },
  'node5520692922': {
    sections: {
      "Entradas": ["Consomé con huevo", "Machas gratinadas con parmesano", "Camarones al ajillo", "Ostiones gratinados"],
      "Platos de fondo": ["Lomo vetado a la parrilla", "Pastel de jaiba", "Chupe de locos", "Salmón a la mantequilla", "Atún de aleta amarilla", "Pastel de choclo", "Cazuela de vacuno"],
      "Ensaladas y acompañamientos": ["Ensalada chilena", "Palmitos con palta", "Tomate con palta", "Arroz", "Puré normal o picante", "Papas fritas"],
      "Sándwiches y hamburguesas": ["Ave mayo", "Churrasco italiano de lomo vetado", "Hamburguesa vegetariana estilo italiano"],
      "Postres": ["Crème brûlée", "Crêpes Suzette", "Torta de zanahoria", "Leche asada", "Kuchen de nueces", "Cheesecake de frutos rojos"],
      "Cafetería y bebidas": ["Espresso y café americano", "Chocolate caliente", "Once Paladino", "Limonada de hierbas", "Vinos y cervezas"],
    },
    examples: 'Cocina chilena, con opciones vegetarianas y veganas indicadas por el restaurante.',
    links: [['Carta del restaurante (PDF)', 'https://www.paladino.cl/wp-content/uploads/2026/01/CARTA-2026.pdf']],
  },
  'node2357999260': {
    sections: {
      "Platos de fondo": ["Pavo relleno", "Conejo en salsa de mostaza", "Pato confitado", "Filete mignon"],
      "Desayuno": ["Huevos revueltos", "Bollería", "Fruta, yogur y cereales"],
    },
    examples: 'Cocina francesa. El restaurante menciona conejo a la mostaza y pato confitado.',
    links: [['Carta del restaurante', 'https://www.lapetitefrance.cl/carta']],
  },
  'node4039338457': {
    links: [
      ['Carta de lunes a jueves', 'https://cascadadelasanimas.cl/gastronomia/carta-la-tribu-lunes-a-jueves/'],
      ['Carta de viernes a domingo y festivos', 'https://cascadadelasanimas.cl/gastronomia/carta-la-tribu/'],
    ],
  },
  'node10893330406': {
    sections: {
      "Para empezar": ["Pan horneado con pesto"],
      "Pizzas": ["Mozzarella, tomate y albahaca", "Aceitunas y queso azul", "Champiñones asados y ajo", "Carne mechada y palta"],
      "Dulces y postres": ["Cannoli de ricotta", "Brownie con helado", "Kuchen de nuez", "Tarta de limón"],
    },
    examples: 'Pizzas artesanales y sándwiches.',
    links: [['Carta de Patio La Dominga', 'https://www.patioladominga.cl/carta/']],
  },
  'node10897672005': {
    sections: {
      "Pastas": ["Canelones artesanales"],
      "Pizzas": ["Capricciosa de jamón, alcachofa y aceitunas"],
      "Postres": ["Papayas con crema", "Tiramisú", "Panna cotta"],
      "Bebidas": ["Té de hierbas del jardín", "Schop artesanal Palestra"],
    },
    examples: 'Pastas artesanales y pizzas.',
    links: [['Carta de referencia · edición 2023', 'https://es.scribd.com/document/561280547/Carta-Calypso-Web'], ['Ficha gastronómica', 'https://www.cajondelmaipo.com/lugar/trattoria-calypso/']],
  },
  'node6808413217': {
    sections: {
      "Platos de fondo": ["Lomo a la plancha", "Lomo a lo pobre", "Chorrillana de carne, pollo y choricillo"],
      "Sánguches": ["Barros Luco", "Chacarero", "Churrasco italiano", "Completo tradicional"],
      "Hamburguesas": ["Italiana", "Con cheddar", "Con tocino y salsa BBQ"],
    },
    examples: 'Carnes, ahumados y tablas para compartir.',
    links: [['Carta y enlaces del restaurante', 'https://fiweex.com/links/lataberna']],
  },
  'node4404984034': {
    sections: {
      "Carnes": ["Lomo liso con relleno de queso", "Costillar de cerdo", "Asado de tira", "Lomo a lo pobre"],
      "Pescados": ["Salmón a la plancha"],
      "Pastas": ["Boloñesa", "Con camarón", "Con pesto", "Alfredo"],
    },
    links: [['Carta de Alkamari', 'https://santuariodelrio.cl/carta-restaurante-alkamari/']],
  },
  'la-quena-restaurante': {
    examples: 'Cocina chilena de campo y cordillera.',
    links: [['Cartas fotografiadas por visitantes', 'https://es.restaurantguru.com/La-Quena-Restaurante-Puente-Alto/menu']],
  },
  'route-g25': {
    sections: {
      "Platos de fondo": ["Bife de lomo vetado", "Filete de pollo", "Salmón a la plancha", "Costillar al horno", "Reineta a la plancha", "Lomo saltado"],
      "Vegetariano": ["Ceviche de champiñones"],
      "Acompañamientos": ["Arroz", "Papas fritas", "Puré"],
      "Bar": ["Cóctel de vodka y espresso"],
    },
    examples: 'Carta de restaurante y menú de cafetería.',
    links: [['Carta del restaurante', 'https://www.routeg25restaurant.cl/restaurant']],
  },
  'cafeteria-las-animas': {
    examples: 'Café y pastelería.',
    links: [['Carta de la cafetería', 'https://cascadadelasanimas.cl/gastronomia/carta-cafeteria/']],
  },
  'alto-del-canelo': {
    examples: 'Carnes a la parrilla y cocina chilena.',
    links: [['Carta del restaurante', 'https://menu.fu.do/elaltodelcanelo/qr-menu'], ['Menú para adultos mayores (PDF)', 'https://altodelcanelo.cl/assets/docs/menu-adulto-mayor.pdf']],
  },
  'trattoria-bramasole': {
    sections: {
      "Pizzas": ["Pollo BBQ, queso azul y tocino", "Champiñón y queso de cabra"],
      "Pastas y especialidades": ["Fetuccini nero de mare", "Espaguetis con carne mechada", "Fetuccini con plateada al vino", "Milanesa de pollo napolitana"],
    },
    photos: {
      "Fetuccini nero de mare": "https://tofuu.getjusto.com/orioneat-local/resized2/etDa2NAmyKgxRuv7a-800-x.webp",
    },
    examples: 'Antipastos, pizzas, pastas rellenas y especialidades italianas.',
    links: [['Carta y pedidos del restaurante', 'https://www.bramasole.cl/pedir']],
  },
  'restaurante-casa-maipo': {
    sections: {
      "Entradas y ensaladas": ["Tabulé de quinoa", "Trilogía de empanadas", "Ensalada de salmón y aceitunas"],
      "Carnes": ["Lomo vetado", "Plateada", "Costillar", "Pechuga a la parrilla"],
      "Pastas y veganos": ["Ravioles de mechada", "Pasta rellena de jaiba", "Hamburguesa de garbanzo y betarraga"],
      "Postres": ["Torta helada de frutas", "Papaya con helado", "Mote con huesillos"],
    },
    examples: 'Empanadas, tabulé de quinoa y lomo al estilo de la casa.',
    links: [['Carta de Magma', 'https://casamaipo.cl/carta-magma-restaurante/']],
  },
  'cilantro-tapas-bar': {
    sections: {
      "Entradas y tapas": ["Croquetas ibéricas con queso de cabra", "Empanada de pino", "Sopa de tomate"],
      "Platos principales": ["Cerdo con champiñones", "Lomo con papas rústicas", "Salmón con puré de coliflor", "Humita casera"],
      "Postres": ["Churros con helado y fruta", "Helado con salsa de fresa"],
    },
    examples: 'Tapas españolas y cocina de autor.',
    links: [['Carta del restaurante', 'https://www.cilantrorestaurant.cl/menu.html']],
  },
  'pizzeria-la-corona': {
    sections: {
      "Entradas": ["Papas rústicas con mechada y queso cheddar", "Papas fritas"],
      "Pizzas": ["Pizzas vegetarianas", "Pizza Reina"],
    },
    examples: 'Pizzas, pastas, sándwiches, cafetería y postres.',
    links: [['Carta y pedidos de la pizzería', 'https://pizzeria-la-corona.ola.click/products']],
  },
  'casona-vizcamaipo': {
    sections: {
      "Entradas": ["Consomé", "Machas gratinadas", "Empanadas fritas de pino, queso o mechada"],
      "Carnes y pollos": ["Lomo mar y tierra", "Costillar asado", "Pollo con salsa de champiñones", "Lomo a lo pobre", "Cazuela de vacuno", "Pastel de choclo"],
      "Pescados y mariscos": ["Salmón a la plancha", "Reineta con salsa margarita"],
      "Pastas y vegetarianos": ["Lasaña boloñesa", "Pasta al pesto", "Timbal de cuscús", "Tortilla de verduras"],
      "Para compartir": ["Chorrillana clásica o vegetariana", "Tabla mixta", "Tabla de carnes"],
      "Postres": ["Sopaipillas pasadas", "Panqueques con manjar", "Brownie con helado", "Torta del día"],
      "Bebidas": ["Limonada", "Jugos", "Borgoña", "Pisco sour"],
    },
    examples: 'Cocina casera y platos chilenos.',
    links: [['Carta de la casona', 'https://www.casonavizcamaipo.cl/pages/carta'], ['Menú del día', 'https://www.casonavizcamaipo.cl/pages/menu-del-dia']],
  },
  'casa-rustica-peru-fusion': {
    sections: {
      "Entradas calientes": ["Pulpo a la parrilla", "Camarones en panko", "Machas al parmesano", "Jalea mixta"],
      "Entradas frías": ["Ceviche carretillero", "Tiradito criollo", "Ceviche marino"],
      "Platos de fondo": ["Fetuccini a la huancaína con brocheta de atún", "Salmón a lo macho", "Lomo saltado a lo pobre", "Fetuccini al pesto con filete", "Chupe de congrio y mariscos"],
      "Postres": ["Suspiro a la limeña"],
    },
    photos: {
      "Pulpo a la parrilla": "https://carta.casarustica.cl/wp-content/uploads/2025/10/pulpo_-770x770.jpeg",
      "Ceviche carretillero": "https://carta.casarustica.cl/wp-content/uploads/2025/10/IMG-20260818-WA0019-e1787161155439-770x770.jpg",
      "Fetuccini a la huancaína con brocheta de atún": "https://carta.casarustica.cl/wp-content/uploads/2025/10/huanc_broche-770x770.jpeg",
    },
    links: [['Carta digital de Casa Rústica', 'https://carta.casarustica.cl/']],
  },
  'restaurante-casa-primal': {
    examples: 'Cocina de temporada con productos locales.',
    links: [['Carta de Casa Primal', 'https://gx18.admintour.com/CartaDigital/?hotel=173']],
  },
  'terruno-san-alfonso': {
    sections: {
      "Entradas": ["Empanadas al horno de queso con champiñón o pollo"],
      "Platos de fondo": ["Filete envuelto en tocino", "Pechuga a la plancha"],
      "Para compartir": ["Tabla de papas fritas, lomo, pollo BBQ, choricillo y costillar"],
    },
    links: [['Carta digital de Terruño', 'https://www.lacarte.cl/menu/574/terruno/']],
  },
  'entre-pisco-y-pebre': {
    sections: {
      "Ensaladas": ["El Trauco, con quinoa y queso de cabra", "La Pincoya, con pollo y nueces"],
      "Pescados y mariscos": ["Pastel del Puerto de reineta y camarón gratinados"],
    },
    examples: 'Cocina chilena con pescados y mariscos.',
    links: [['Carta de referencia · edición 2020 (PDF)', 'https://images.myguide-cdn.com/chile/attachments/en_company_107823_menu-entre-pisco-y-pebre-708075.pdf'], ['Ficha gastronómica', 'https://cajondelmaipochile.cl/entre-pisco-y-pebre/']],
  },
  'node12464115733': {
    examples: 'Hamburguesas y acompañamientos.',
    links: [['Carta digital de HACS Burger', 'https://www.hegebean.com/menu/']],
  },
  'node1402841296': {
    sections: {
      "Parrilladas": ["Parrillada tradicional", "Parrillada especial Rancho"],
    },
    examples: 'Parrilladas, carnes y entradas.',
    links: [['Carta de referencia publicada por terceros', 'https://es.scribd.com/document/713912042/CARTA-RESTAURANTE-RANCHO-DEL-CHE']],
  },
  'node13018067101': {
    links: [['Oferta gastronómica del parque', 'https://parquealmendro.com/restaurante-y-restobar-en-el-cajon-del-maipo/']],
  },
  'caleta-del-maipo': {
    sections: {
      "Pescados y mariscos": ["Merluza frita", "Reineta frita", "Chupe de mariscos"],
    },
    examples: 'Pescados y mariscos.',
    links: [['Selección parcial publicada por terceros', 'https://carta.menu/restaurants/san-jose-de-maipo/caleta-del-maipo/menu']],
  },
  'espacio-cordillerano': {
    links: [['Carta publicada por terceros', 'https://es.restaurantguru.com/Espacio-Cordillerano-Puente-Alto/menu']],
  },
  'carcasson-restobar': {
    examples: 'Pizzas.',
    links: [['Selección parcial publicada por terceros', 'https://carta.menu/restaurants/el-manzano-3/espacio-carcasson']],
  },
  'la-parrilla-de-jose': {
    examples: 'Parrilladas y carnes.',
    links: [['Platos publicados por terceros', 'https://wanderlog.com/es/place/details/3236967/la-parrilla-de-jose']],
  },
  'node12464115752': {
    examples: 'Cocina regional.',
    links: [['Referencia gastronómica', 'https://santiagonocturno.com/local/cajon-del-plato/']],
  },
  'node11038474578': {
    examples: 'Waffles, café y pastelería.',
    links: [['Referencia de la cafetería (PDF)', 'https://www.altomaipo.com/wp-content/uploads/2022/02/Guiainteractivaproveedores-locales.pdf#page=8']],
  },
  'node11217954306': {
    links: [['Referencia del café literario', 'https://www.topexplora.com/destinos/cajon-del-maipo/atracciones/jennies-cafe-literario/']],
  },
  'node11038474588': {
    examples: 'Cocina peruana.',
    links: [['Referencia gastronómica', 'https://es.restaurantguru.com/Cajon-Peruano-Restaurante-Puente-Alto']],
  },
  'node12464115748': {
    links: [['Referencia gastronómica', 'https://thesantiagoguide.com/food-and-drink/restaurants/sajama-restaurante']],
  },
  'el-rincon-de-susana': {
    links: [['Referencia gastronómica', 'https://escapadascajondelmaipo.com/trip/restaurante-el-rincon-de-susana-las-vertientes-cajon-del-maipo/']],
  },
  'chey-melocoton': {
    examples: 'Sánguches.',
    links: [['Referencia de la sucursal El Melocotón', 'https://wanderlog.com/es/place/details/16172464/sangucheria-chey--sucursal-melocot%C3%B3n']],
  },
  'adiccion-del-maipo': {
    examples: 'Chocolate artesanal, bombones, café y pastelería.',
    links: [['Oferta publicada por Adicción del Maipo', 'https://chocolatesadomicilio.cl/pages/cafeterias-en-el-cajon-del-maipo-adiccion-del-maipo']],
  },
  'la-costilleria-bbq': {
    examples: 'Carnes y embutidos ahumados.',
    links: [['Referencia gastronómica', 'https://www.sluurpy.com/es/san-jos%C3%A9-de-maipo/restaurant/8921328/la-costilleria-bbq']],
  },
  'restaurante-hosteria-millahue': {
    links: [['Opciones de alimentación de la hostería', 'https://hosteriamillahue.com/estadia-millahue/']],
  },
  'restaurante-hosteria-banos-morales': {
    examples: 'Desayuno, almuerzo y cena con cocina chilena.',
    links: [['Referencia gastronómica', 'https://www.andesdelmaipo.com/chile/zona-central-santiago-y-valparaiso/andesdelmaipo/restaurantes/14237-hosteria-banos-morales-restaurante']],
  },
  'restaurante-refugio-aleman': {
    links: [['Información del restaurante del refugio', 'https://dav.cl/refugios/refugio-aleman-lo-valdes/']],
  },
  'el-olivillo-restaurante': {
    links: [['Información del restaurante y bar', 'https://el-morado.cl/restaurante-bar/']],
  },
  'node1379587235': {
    sections: {
      "Entradas": ["Empanadas de pino, queso o napolitana", "Palta reina con pollo o atún", "Tomate relleno"],
      "Platos de fondo": ["Reineta a la mantequilla", "Carne al jugo", "Pastel de choclo tradicional o vegano", "Costillas de cerdo", "Lomo saltado", "Salmón"],
      "Acompañamientos": ["Ensalada chilena", "Puré", "Arroz", "Papas fritas"],
    },
    examples: 'Cocina chilena y peruana. La carta tiene platos de fondo.',
    links: [['Carta de Rancho El Añil', 'https://www.qrcarta.com/restaurant/el-manzano/rancho-el-anil/3637/?id_carta=7657&type=carta']],
  },
  'way576370127': {
    sections: {
      "Para comer": ["Empanadas"],
      "Dulces": ["Kuchen", "Pie de limón"],
    },
    examples: 'Empanadas y pastelería.',
    links: [['Oferta descrita por visitantes', 'https://es.restaurantguru.com/Empanadas-Los-Hornos-de-Rio-Seco-Chile']],
  },
  'restaurant-inesita': {
    examples: 'Cocina tradicional chilena.',
    links: [['Referencia gastronómica', 'https://www.tripadvisor.cl/Restaurant_Review-g303680-d23934668-Reviews-Restaurant_Inesita-San_Jose_de_Maipo_Santiago_Metropolitan_Region.html']],
  },
  'node4741885423': {
    links: [['Referencia gastronómica', 'https://www.tripadvisor.cl/Restaurant_Review-g303680-d9875815-Reviews-Sabores_de_Montana-San_Jose_de_Maipo_Santiago_Metropolitan_Region.html']],
  },
  'way1188776148': {
    links: [['Referencia gastronómica (PDF)', 'https://www.altomaipo.com/wp-content/uploads/2022/02/Guiainteractivaproveedores-locales.pdf#page=7']],
  },
  'node5835183685': {
    sections: {
      "Pizzas": ["Margarita", "Pizza infantil de salame"],
      "Hamburguesas y sándwiches": ["Hamburguesa con palta y tomate", "Hamburguesa con cheddar y tocino", "Hamburguesa de tempeh", "Sándwich de carne laminada"],
      "Cervezas": ["Lagertija y otras artesanales de Jauría"],
    },
    examples: 'Pizzas, cerveza artesanal, helados y café.',
    links: [['Carta de la cervecería', 'https://cervezajauria.cl/pages/carta']],
  },
  'antiguo-sueno': {
    sections: {
      "Entradas": ["Papas Antiguo Sueño"],
    },
    links: [['Sitio del restorán · botón Ver Menú', 'https://antiguo-sueno.vercel.app/']],
  },
  'way576370126': {
    examples: 'Platos tradicionales y cafetería.',
    links: [['Oferta publicada por el restaurante', 'https://secretodelagua.cl/']],
  },
  'node1243863783': {
    examples: 'Chocolatería artesanal y salón de té.',
    links: [['Referencia gastronómica', 'https://www.cajondelmaipo.com/lugar/luna-llena/']],
  },
  'way554584670': {
    sections: {
      "Para comer": ["Empanadas", "Preparaciones de cerdo"],
    },
    examples: 'Empanadas y platos de carne, según visitantes.',
    links: [['Referencia gastronómica', 'https://restaurantguru.com/Restaurant-Sol-y-Nieve-Chile']],
  },
  'luka-food-and-coffee': {
    sections: {
      "Para comer": ["Hamburguesas", "Empanadas"],
    },
    examples: 'Hamburguesas y empanadas, según visitantes.',
    links: [['Platos publicados por terceros', 'https://wanderlog.com/place/details/7824483/luka-food--coffee']],
  },
  'emporio-del-yeso': {
    examples: 'Cafetería y cocina chilena.',
    links: [['Referencia gastronómica', 'https://www.tripadvisor.cl/Restaurant_Review-g303680-d33097502-Reviews-Emporio_Del_Yeso-San_Jose_de_Maipo_Santiago_Metropolitan_Region.html']],
  },
};
