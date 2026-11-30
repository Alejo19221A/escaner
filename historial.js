// =====================================================================
// historial.js – Historial de envíos, Abrir PDF y Recibir desde Compartir (versión 2.10.1)
// Guarda en ESTE celular cada PDF que se comparte o se guarda, con su
// registro: quién lo envió, cuándo, de qué paciente y cómo salió.
// Se borra solo a los 7 días. Nada sale del celular.
// La vista previa usa PDF.js (libs/pdfjs), que se carga solo al usarla.
// Usa funciones de app.js, por eso se carga DESPUÉS de app.js.
// =====================================================================
const DIAS_HISTORIAL = 7;
const UN_DIA = 24 * 60 * 60 * 1000;
let enviosCache = [];   // registros en memoria: para buscar y avisar duplicados al instante
let bdHistorial = null;

// ---------- Base de datos del historial (aparte del respaldo del trabajo) ----------
function abrirBDHistorial() {
    if (!bdHistorial) {
        bdHistorial = new Promise((resolve, reject) => {
            if (!window.indexedDB) { reject(new Error('Sin almacenamiento para el historial')); return; }
            const pedido = indexedDB.open('escanerHistorial', 1);
            pedido.onupgradeneeded = () => pedido.result.createObjectStore('envios', { keyPath: 'id' });
            pedido.onsuccess = () => resolve(pedido.result);
            pedido.onerror = () => reject(pedido.error);
        });
        bdHistorial.catch(() => { bdHistorial = null; });
    }
    return bdHistorial;
}

function enHistorial(accion) {
    return abrirBDHistorial().then(bd => new Promise((resolve, reject) => {
        const tx = bd.transaction('envios', 'readwrite');
        const pedido = accion(tx.objectStore('envios'));
        tx.oncomplete = () => resolve(pedido ? pedido.result : undefined);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('No se guardó el historial'));
    }));
}

// Lee el historial y borra lo que tenga más de 7 días
async function cargarHistorial() {
    try {
        const todos = await enHistorial(a => a.getAll());
        const limite = Date.now() - DIAS_HISTORIAL * UN_DIA;
        const viejos = todos.filter(r => r.fecha < limite);
        if (viejos.length) await enHistorial(a => { viejos.forEach(r => a.delete(r.id)); });
        enviosCache = todos.filter(r => r.fecha >= limite).sort((a, b) => b.fecha - a.fecha);
    } catch (err) {
        console.error(err);
    }
}

// ---------- Ayudantes de fechas y texto ----------
function inicioDia(diasAtras = 0) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - diasAtras);
    return d.getTime();
}
const horaDe = t => new Date(t).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
function cuandoDe(t) {
    if (t >= inicioDia(0)) return `hoy ${horaDe(t)}`;
    return `${new Date(t).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })} ${horaDe(t)}`;
}
function nombreDia(t) {
    if (t >= inicioDia(0)) return 'Hoy';
    if (t >= inicioDia(1)) return 'Ayer';
    return new Date(t).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });
}
const sinTildes = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const textoDestino = d => (d === 'Otro' ? 'otra app' : d);

// ---------- Usuario de este celular ----------
function usuarioActual() {
    return `${localStorage.getItem('usuNombre') || ''} ${localStorage.getItem('usuApellido') || ''}`.trim();
}
function actualizarUsuarioMenu() {
    const u = usuarioActual();
    document.getElementById('usuarioTexto').textContent = u ? `Usuario: ${u}` : 'Escribir mi nombre';
}
const nombreDlg = document.getElementById('nombreDlg');
function abrirNombre(obligatorio) {
    document.getElementById('usuNombre').value = localStorage.getItem('usuNombre') || '';
    document.getElementById('usuApellido').value = localStorage.getItem('usuApellido') || '';
    document.getElementById('usuCancelar').style.display = obligatorio ? 'none' : '';
    nombreDlg.classList.add('visible');
}
function guardarNombre() {
    const limpiar = s => s.trim().replace(/\s+/g, ' ');
    const n = limpiar(document.getElementById('usuNombre').value);
    const a = limpiar(document.getElementById('usuApellido').value);
    if (n.length < 2 || a.length < 2) { alert('Escribe tu nombre y tu apellido.'); return; }
    localStorage.setItem('usuNombre', n);
    localStorage.setItem('usuApellido', a);
    nombreDlg.classList.remove('visible');
    actualizarUsuarioMenu();
    estado.textContent = `✅ Hola, ${n}`;
}
document.getElementById('usuGuardar').addEventListener('click', guardarNombre);
document.getElementById('usuApellido').addEventListener('keydown', e => { if (e.key === 'Enter') guardarNombre(); });
document.getElementById('usuCancelar').addEventListener('click', () => nombreDlg.classList.remove('visible'));
document.getElementById('usuarioBtn').addEventListener('click', () => abrirNombre(false));

// ---------- ¿A dónde lo enviaste? (opcional; recuerda la última elección) ----------
const destinoActivo = () => localStorage.getItem('preguntarDestino') !== 'no';
function actualizarOpcionDestino() {
    document.getElementById('destinoOpcionTexto').textContent =
        `Preguntar destino al compartir: ${destinoActivo() ? 'Sí' : 'No'}`;
}
document.getElementById('destinoOpcionBtn').addEventListener('click', () => {
    localStorage.setItem('preguntarDestino', destinoActivo() ? 'no' : 'si');
    actualizarOpcionDestino();
    estado.textContent = destinoActivo()
        ? '✅ La app preguntará a dónde enviaste cada PDF'
        : '✅ La app ya no preguntará a dónde enviaste';
});

function preguntarDestino() {
    if (!destinoActivo()) return Promise.resolve('');
    const capa = document.getElementById('destinoDlg');
    const ultimo = localStorage.getItem('ultimoDestino') || '';
    capa.querySelectorAll('button[data-destino]').forEach(b =>
        b.classList.toggle('sugerido', !!ultimo && b.dataset.destino === ultimo));
    capa.classList.add('visible');
    return new Promise(resolve => {
        capa.onclick = e => {
            const boton = e.target.closest('button[data-destino]');
            if (e.target !== capa && !boton) return;
            capa.classList.remove('visible');
            capa.onclick = null;
            const elegido = boton ? boton.dataset.destino : '';
            if (elegido) localStorage.setItem('ultimoDestino', elegido);
            resolve(elegido);
        };
    });
}

// ---------- Anotar envíos (lo llama app.js al Guardar o Compartir) ----------
// indices: qué PDF de la lista se enviaron; como: 'Guardado' o 'Compartido'
async function anotarEnvio(indices, blobs, nombres, como) {
    const lista = archivos(); // de app.js: cada PDF con sus páginas y sus datos
    const ahora = Date.now();
    const nuevos = indices.map(i => {
        const a = lista[i] || { paginas: [], datos: {} };
        const d = a.datos || {};
        return {
            id: `${ahora}-${i}-${Math.random().toString(36).slice(2, 6)}`,
            fecha: ahora,
            usuario: usuarioActual(),
            tipo: tipoDoc,
            cedula: (d.cedula || '').replace(/\D/g, ''),
            paciente: tipoDoc === 'paciente' ? limpiarNombre(d.nombre || '') : '',
            titulo: tipoDoc === 'normal' ? limpiarTitulo(d.titulo || '') : '',
            archivo: nombres[i],
            paginas: a.paginas.length,
            como,
            destino: '',
            reenvios: [],
            pdf: blobs[i]
        };
    });
    try {
        await enHistorial(alm => { nuevos.forEach(r => alm.put(r)); });
        enviosCache = [...nuevos, ...enviosCache];
    } catch (err) {
        console.error(err);
        return;
    }
    if (como === 'Compartido') {
        const destino = await preguntarDestino();
        if (destino) {
            nuevos.forEach(r => { r.destino = destino; });
            enHistorial(alm => { nuevos.forEach(r => alm.put(r)); }).catch(err => console.error(err));
        }
    }
}

// ---------- Aviso de posible duplicado (lo usa la ventana de guardar) ----------
function textoDuplicados(lista) {
    if (tipoDoc !== 'paciente') return '';
    const hoy = inicioDia(0);
    const avisos = [];
    lista.forEach(a => {
        const c = ((a.datos && a.datos.cedula) || '').replace(/\D/g, '');
        if (c.length < 5) return;
        const previo = enviosCache.find(r => r.cedula === c && r.fecha >= hoy);
        if (previo) avisos.push(`La cédula ${formatoCedula(c)} ya se envió hoy a las ${horaDe(previo.fecha)}.`);
    });
    return avisos.length ? `${avisos.join(' ')} Revisa que no sea un duplicado.` : '';
}

// ---------- Pantalla del historial ----------
const historialDlg = document.getElementById('historialDlg');
let hiFiltroDias = 'hoy';
let hiFiltroTipo = 'todos';

function filtrarEnvios() {
    const texto = sinTildes(document.getElementById('hiBuscar').value.trim());
    const digitos = texto.replace(/\D/g, '');
    const hoy = inicioDia(0), ayer = inicioDia(1);
    return enviosCache.filter(r => {
        if (hiFiltroTipo !== 'todos' && r.tipo !== hiFiltroTipo) return false;
        if (texto) { // al buscar, se busca en los 7 días
            if (digitos.length >= 3 && r.cedula.includes(digitos)) return true;
            return sinTildes(`${r.paciente} ${r.titulo} ${r.archivo} ${r.usuario}`).includes(texto);
        }
        if (hiFiltroDias === 'hoy') return r.fecha >= hoy;
        if (hiFiltroDias === 'ayer') return r.fecha >= ayer && r.fecha < hoy;
        return true;
    });
}

function dibujarHistorial() {
    const lista = filtrarEnvios();
    const buscando = document.getElementById('hiBuscar').value.trim() !== '';

    // Resumen: cuántos PDF envió cada persona
    const porPersona = {};
    lista.forEach(r => { const u = r.usuario || 'Sin nombre'; porPersona[u] = (porPersona[u] || 0) + 1; });
    const titulo = buscando ? 'Resultados (últimos 7 días)'
        : { hoy: 'Enviados hoy', ayer: 'Enviados ayer', todos: 'Últimos 7 días' }[hiFiltroDias];
    const filas = Object.entries(porPersona)
        .map(([u, n]) => `<div><span>${escaparHTML(u)}</span><b>${n} PDF</b></div>`).join('');
    const total = Object.keys(porPersona).length > 1 ? `<div><span>Total</span><b>${lista.length} PDF</b></div>` : '';
    document.getElementById('hiResumen').innerHTML =
        lista.length ? `<p class="hiResTitulo">${titulo}</p>${filas}${total}` : '';

    // Lista agrupada por día
    const cont = document.getElementById('hiLista');
    if (!lista.length) {
        cont.innerHTML = `<p class="hiVacio">${buscando ? 'No se encontraron envíos con esa búsqueda.' : 'No hay envíos en este período.'}</p>`;
        return;
    }
    let html = '', diaActual = '';
    lista.forEach(r => {
        const dia = nombreDia(r.fecha);
        if (dia !== diaActual) { html += `<h3 class="hiDia">${dia}</h3>`; diaActual = dia; }
        const quien = r.tipo === 'paciente'
            ? `CC ${formatoCedula(r.cedula)} · ${r.paciente}`
            : r.titulo || r.archivo;
        const como = r.destino ? `${r.como} por ${textoDestino(r.destino)}` : r.como;
        const quedan = Math.max(1, Math.ceil((r.fecha + DIAS_HISTORIAL * UN_DIA - Date.now()) / UN_DIA));
        let reenvio = '';
        if (r.reenvios && r.reenvios.length) {
            const ultimo = r.reenvios[r.reenvios.length - 1];
            const veces = r.reenvios.length === 1 ? 'una vez' : `${r.reenvios.length} veces`;
            reenvio = `<div class="hiReenvio">Reenviado ${veces} · último ${cuandoDe(ultimo.fecha)}` +
                (ultimo.destino ? ` por ${escaparHTML(textoDestino(ultimo.destino))}` : '') + '</div>';
        }
        html += `<div class="hiItem" data-id="${r.id}">
      <div class="hiFila1"><b>${horaDe(r.fecha)}</b><span>${escaparHTML(quien)}</span></div>
      <div class="hiFila2">${r.paginas} ${r.paginas === 1 ? 'pág.' : 'págs.'} · ${escaparHTML(como)} · ${escaparHTML(r.usuario || 'Sin nombre')}</div>
      ${reenvio}
      <div class="hiFila3">Se borra en ${quedan} ${quedan === 1 ? 'día' : 'días'}</div>
    </div>`;
    });
    cont.innerHTML = html;
}

// Abrir y cerrar el historial
document.getElementById('historialBtn').addEventListener('click', async () => {
    await cargarHistorial();
    historialDlg.classList.add('visible');
    dibujarHistorial();
});
document.getElementById('hiCerrar').addEventListener('click', () => historialDlg.classList.remove('visible'));
document.getElementById('hiBuscar').addEventListener('input', dibujarHistorial);

// Filtros: Hoy / Ayer / 7 días y Todos / Paciente / Documento
function marcarFiltro(grupo, activo) {
    document.querySelectorAll(`#${grupo} button`).forEach(b => b.classList.toggle('activo', b === activo));
}
document.getElementById('hiDias').addEventListener('click', e => {
    const b = e.target.closest('button[data-dias]');
    if (!b) return;
    hiFiltroDias = b.dataset.dias;
    marcarFiltro('hiDias', b);
    dibujarHistorial();
});
document.getElementById('hiTipos').addEventListener('click', e => {
    const b = e.target.closest('button[data-tipo]');
    if (!b) return;
    hiFiltroTipo = b.dataset.tipo;
    marcarFiltro('hiTipos', b);
    dibujarHistorial();
});

// Tocar un envío: se abre la vista previa
document.getElementById('hiLista').addEventListener('click', e => {
    const item = e.target.closest('.hiItem');
    if (!item) return;
    const r = enviosCache.find(x => x.id === item.dataset.id);
    if (r) abrirVisor(r);
});

// ---------- Vista previa del PDF (PDF.js) ----------
const visorDlg = document.getElementById('visorDlg');
const viPaginas = document.getElementById('viPaginas');
let viRegistro = null;  // envío que se está viendo
let viURLs = [];        // imágenes de las páginas (se liberan al cerrar)
let viTurno = 0;        // evita mezclar páginas si se abre otro PDF rápido
let viZoom = 1;
let pdfjsPromesa = null;
let pdfEnVista = null;  // 2.8: PDF que se está mirando antes de traerlo a la app
const MAX_VISTA = 50;   // 2.10: la vista previa muestra hasta 50 páginas (para no llenar la memoria)

// Carga PDF.js solo la primera vez que se necesita
function cargarPDFjs() {
    if (!pdfjsPromesa) {
        pdfjsPromesa = new Promise((resolve, reject) => {
            if (window.pdfjsLib) { resolve(window.pdfjsLib); return; }
            const s = document.createElement('script');
            s.src = 'libs/pdfjs/pdf.min.js';
            s.onload = () => {
                const lib = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
                if (!lib) { reject(new Error('PDF.js no cargó')); return; }
                lib.GlobalWorkerOptions.workerSrc = 'libs/pdfjs/pdf.worker.min.js';
                resolve(lib);
            };
            s.onerror = () => reject(new Error('No se encontró libs/pdfjs/pdf.min.js'));
            document.head.appendChild(s);
        });
        pdfjsPromesa.catch(() => { pdfjsPromesa = null; });
    }
    return pdfjsPromesa;
}

function limpiarVisor() {
    viURLs.forEach(u => URL.revokeObjectURL(u));
    viURLs = [];
    viPaginas.innerHTML = '';
}

async function abrirVisor(r) {
    const turno = ++viTurno;
    viRegistro = r;
    limpiarVisor();
    document.getElementById('viTitulo').textContent = r.archivo;
    visorDlg.classList.add('visible');
    ponerZoom(1);
    viPaginas.scrollTop = 0;
    viPaginas.innerHTML = '<p class="viCargando">Cargando vista previa...</p>';
    let doc = null;
    try {
        const lib = await cargarPDFjs();
        const datos = new Uint8Array(await r.pdf.arrayBuffer());
        // isEvalSupported: false = protección contra PDF maliciosos
        doc = await lib.getDocument({ data: datos, isEvalSupported: false }).promise;
        if (turno !== viTurno) return;
        viPaginas.innerHTML = '';
        const anchoMeta = Math.min(1400, Math.round(viPaginas.clientWidth * (window.devicePixelRatio || 1) * 1.5));
        const hastaN = Math.min(doc.numPages, MAX_VISTA); // 2.10: hasta 50 páginas
        for (let n = 1; n <= hastaN; n++) {
            if (turno !== viTurno) return;
            const pagina = await doc.getPage(n);
            const base = pagina.getViewport({ scale: 1 });
            const vista = pagina.getViewport({ scale: anchoMeta / base.width });
            const c = document.createElement('canvas');
            c.width = Math.round(vista.width);
            c.height = Math.round(vista.height);
            await pagina.render({ canvasContext: c.getContext('2d'), viewport: vista }).promise;
            const blob = await aBlob(c, 0.85); // de app.js: la página como imagen liviana
            liberar(c);
            pagina.cleanup();
            if (turno !== viTurno) return;
            const url = URL.createObjectURL(blob);
            viURLs.push(url);
            const img = document.createElement('img');
            img.src = url;
            img.alt = `Página ${n}`;
            viPaginas.appendChild(img);
        }
        // 2.10: si el PDF tiene más páginas, se avisa al final
        if (doc.numPages > hastaN && turno === viTurno) {
            const nota = document.createElement('p');
            nota.className = 'viCargando';
            nota.textContent = `Vista previa: primeras ${hastaN} de ${doc.numPages} páginas.`;
            viPaginas.appendChild(nota);
        }
    } catch (err) {
        console.error(err);
        if (turno === viTurno) {
            viPaginas.innerHTML = '<p class="viCargando">No se pudo mostrar la vista previa. Puedes reenviarlo o guardarlo.</p>';
        }
    } finally {
        if (doc) doc.destroy();
    }
}

function cerrarVisor() {
    viTurno++;
    visorDlg.classList.remove('visible', 'modoAbrir'); // 2.8
    limpiarVisor();
    viRegistro = null;
    pdfEnVista = null; // 2.8
}
document.getElementById('viCerrar').addEventListener('click', cerrarVisor);

// Zoom: botones y pellizco con dos dedos (mantiene el punto que se está mirando)
function ponerZoom(nuevo, cx = viPaginas.clientWidth / 2, cy = viPaginas.clientHeight / 2) {
    nuevo = Math.min(4, Math.max(1, nuevo));
    const f = nuevo / viZoom;
    const x = viPaginas.scrollLeft + cx, y = viPaginas.scrollTop + cy;
    viZoom = nuevo;
    viPaginas.style.setProperty('--zoom', nuevo);
    viPaginas.scrollLeft = x * f - cx;
    viPaginas.scrollTop = y * f - cy;
}
document.getElementById('viMas').addEventListener('click', () => ponerZoom(viZoom * 1.5));
document.getElementById('viMenos').addEventListener('click', () => ponerZoom(viZoom / 1.5));
document.getElementById('viAjustar').addEventListener('click', () => ponerZoom(1));

let viDist = 0, viZoomInicio = 1;
const distanciaDedos = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
viPaginas.addEventListener('touchstart', e => {
    if (e.touches.length === 2) { viDist = distanciaDedos(e.touches); viZoomInicio = viZoom; }
}, { passive: true });
viPaginas.addEventListener('touchmove', e => {
    if (e.touches.length !== 2 || !viDist) return;
    e.preventDefault();
    const caja = viPaginas.getBoundingClientRect();
    const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - caja.left;
    const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - caja.top;
    ponerZoom(viZoomInicio * distanciaDedos(e.touches) / viDist, cx, cy);
}, { passive: false });
viPaginas.addEventListener('touchend', e => { if (e.touches.length < 2) viDist = 0; });

// Botones de abajo: Reenviar, Guardar y Borrar
document.querySelector('.viPie').addEventListener('click', async e => {
    const boton = e.target.closest('button[data-hacer]');
    if (!boton || !viRegistro) return;
    const r = viRegistro;
    const accion = boton.dataset.hacer;

    if (accion === 'compartir') await reenviar(r);

    if (accion === 'guardar') {
        descargar(r.pdf, r.archivo);
        estado.textContent = '✅ El PDF quedó de nuevo en Descargas';
    }

    if (accion === 'borrar' && await preguntar('¿Borrar este envío del historial?', 'Borrar', 'Cancelar',
        { peligro: true, alerta: true })) {
        try {
            await enHistorial(a => a.delete(r.id));
            enviosCache = enviosCache.filter(x => x.id !== r.id);
            cerrarVisor();
            dibujarHistorial();
        } catch (err) {
            console.error(err);
            estado.textContent = '❌ No se pudo borrar del historial';
        }
    }
});

// Reenviar: abre el menú de Compartir del celular y anota el reenvío
async function reenviar(r) {
    const archivo = new File([r.pdf], r.archivo, { type: 'application/pdf' });
    if (!navigator.canShare || !navigator.canShare({ files: [archivo] })) {
        descargar(r.pdf, r.archivo);
        estado.textContent = '⚠️ Este celular no deja compartir: el PDF quedó en Descargas';
        return;
    }
    try {
        await navigator.share({ files: [archivo], title: r.archivo });
    } catch (err) {
        if (err.name !== 'AbortError') {
            console.error(err);
            estado.textContent = '❌ No se pudo reenviar. Intenta otra vez.';
        }
        return;
    }
    const destino = await preguntarDestino();
    r.reenvios = [...(r.reenvios || []), { fecha: Date.now(), destino }];
    try {
        await enHistorial(a => a.put(r));
    } catch (err) {
        console.error(err);
    }
    dibujarHistorial();
    estado.textContent = '✅ Reenvío anotado en el historial';
}

// ---------- Al abrir la app ----------
cargarHistorial();
actualizarUsuarioMenu();
actualizarOpcionDestino();
if (!usuarioActual()) abrirNombre(true);

// ---------- Abrir PDF: trae las páginas de un PDF a la app (2.9: tal como vienen) ----------
const MAX_PAGINAS_PDF = 300; // 2.10: todas en alta calidad; se traen de a 30

// 2.10: abre el PDF original con PDF.js una sola vez (para las siguientes tandas)
function abrirPDFjs(id) {
    if (!docsPDFjs.has(id)) {
        const blob = pdfsOriginales.get(id);
        const promesa = blob
            ? cargarPDFjs()
                .then(async lib => lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise)
                .catch(err => { console.error(err); docsPDFjs.delete(id); return null; })
            : Promise.resolve(null);
        docsPDFjs.set(id, promesa);
    }
    return docsPDFjs.get(id);
}

// 2.10: dibuja una página del PDF a los DPI indicados, sin pasarse de maxLado píxeles
async function renderizarPagina(doc, numero, dpi, maxLado) {
    const pagina = await doc.getPage(numero);
    let vista = pagina.getViewport({ scale: dpi / 72 });
    const lado = Math.max(vista.width, vista.height);
    if (lado > maxLado) vista = pagina.getViewport({ scale: (dpi / 72) * (maxLado / lado) });
    const c = document.createElement('canvas');
    c.width = Math.round(vista.width);
    c.height = Math.round(vista.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, c.width, c.height);
    await pagina.render({ canvasContext: ctx, viewport: vista }).promise;
    pagina.cleanup();
    return c;
}

// 2.10: una página del PDF original en alta (200 DPI); null si el original no está
async function paginaEnAlta(origen) {
    const doc = await abrirPDFjs(origen.pdf);
    if (!doc) return null;
    return renderizarPagina(doc, origen.n + 1, DPI, 2800);
}

document.getElementById('abrirPdfBtn').addEventListener('click', () => {
    document.getElementById('entradaPDF').click();
});
document.getElementById('entradaPDF').addEventListener('change', e => {
    const archivo = e.target.files[0];
    e.target.value = '';
    if (!archivo) return;
    verPDFAntes(archivo); // 2.8: primero se mira; se trae a la app solo si se pide
});

async function importarPDF(archivo) {
    const textoCargando = document.querySelector('#cargando div');
    await mostrarCargando(true);
    const idPDF = nuevoId();
    try {
        textoCargando.textContent = 'Abriendo PDF...';
        const lib = await cargarPDFjs();
        // isEvalSupported: false = protección contra PDF maliciosos
        const doc = await lib.getDocument({ data: new Uint8Array(await archivo.arrayBuffer()), isEvalSupported: false }).promise;
        const total = doc.numPages;
        if (total > MAX_PAGINAS_PDF &&
            !(await preguntar(`El PDF tiene ${total} páginas. Se pueden traer hasta ${MAX_PAGINAS_PDF}, de a ${TANDA_PDF}.`, 'Continuar', 'Cancelar'))) {
            doc.destroy();
            return;
        }
        // 2.9: se guarda el PDF original para armarlo igual (sin convertirlo en imagen)
        pdfsOriginales.set(idPDF, archivo);
        docsPDFjs.set(idPDF, Promise.resolve(doc)); // 2.10: se reutiliza para las siguientes tandas
        respaldarPDF(idPDF, archivo);
        // 2.10: se trae de a 30; el botón del final trae las siguientes
        pdfPendiente = { id: idPDF, total, limite: Math.min(total, MAX_PAGINAS_PDF), traidas: 0 };
    } catch (err) {
        console.error(err);
        estado.textContent = err && err.name === 'PasswordException'
            ? '❌ Ese PDF tiene contraseña: no se puede abrir'
            : '❌ No se pudo abrir el PDF';
        return;
    } finally {
        textoCargando.textContent = 'Procesando...';
        mostrarCargando(false);
    }
    await traerTanda();
}

// 2.10: trae las siguientes 30 páginas del PDF abierto, todas en alta calidad
async function traerTanda() {
    const p = pdfPendiente;
    if (!p || p.traidas >= p.limite) return;
    const textoCargando = document.querySelector('#cargando div');
    await mostrarCargando(true);
    try {
        const doc = await abrirPDFjs(p.id);
        if (!doc) throw new Error('No se encontró el PDF original');
        const desde = p.traidas + 1;
        const hasta = Math.min(p.limite, p.traidas + TANDA_PDF);
        for (let n = desde; n <= hasta; n++) {
            textoCargando.textContent = `Abriendo PDF: página ${n} de ${hasta}...`;
            const c = await renderizarPagina(doc, n, DPI, 2800);
            p.traidas = n;
            await agregarPagina(c, null, n <= 2, { pdf: p.id, n: n - 1 }); // la cédula solo en las 2 primeras
            liberar(c);
        }
        estado.textContent = p.traidas < p.limite
            ? `✅ Páginas ${desde}–${hasta} de ${p.total}. Para traer más, toca el botón al final`
            : `✅ Se abrieron las ${p.traidas} páginas del PDF tal como vienen`;
    } catch (err) {
        console.error(err);
        estado.textContent = '❌ No se pudieron traer las páginas del PDF';
    } finally {
        textoCargando.textContent = 'Procesando...';
        mostrarCargando(false);
        actualizarBotonTanda();
        respaldarSesion();
    }
}
document.getElementById('tandaBtn').addEventListener('click', () => enCola(traerTanda));

// ---------- Vista previa al abrir un PDF (2.8, idea 53) ----------
// Primero se mira; solo con "Abrir en la app" se traen las páginas.
// Si se cierra, no queda nada guardado
function verPDFAntes(archivo) {
    visorDlg.classList.add('modoAbrir');
    abrirVisor({ pdf: archivo, archivo: archivo.name || 'Documento.pdf' });
    pdfEnVista = archivo; // después de abrirVisor
}

document.querySelector('.viPieAbrir').addEventListener('click', e => {
    const boton = e.target.closest('button[data-abrir]');
    if (!boton || !pdfEnVista) return;
    const archivo = pdfEnVista;
    cerrarVisor();
    if (boton.dataset.abrir === 'escanear') enCola(() => importarPDF(archivo));
});

// La vista previa (abrir PDF o historial) también se cierra por inactividad
setInterval(() => {
    if (visorDlg.classList.contains('visible') &&
        Date.now() - ultimaActividad >= MINUTOS_INACTIVIDAD * 60000) cerrarVisor();
}, 30000);

// ---------- Recibir desde "Compartir" de otra app (2.6 / 2.10.1) ----------
// El service worker guarda un instante lo que llega y abre la app con ?recibir=N.
// Aquí se recoge, se borra esa copia y se abre como vista previa (PDF) o Galería (fotos).
// 2.10.1: si no llega nada, se avisa en qué paso se perdió
async function leerRecibidos() {
    const llegada = new URLSearchParams(location.search).get('recibir');
    if (llegada === null) return [];
    history.replaceState(null, '', location.pathname); // quita ?recibir= de la dirección
    if (!('caches' in window)) {
        alert('⚠️ Este celular no deja recibir archivos desde Compartir.');
        return [];
    }
    const caja = await caches.open('recibidos');
    const nota = await caja.match('diagnostico');
    const detalle = nota ? await nota.text() : '';
    const llaves = (await caja.keys())
        .filter(ll => ll.url.includes('/recibido/'))
        .sort((a, b) => a.url.localeCompare(b.url));
    const lista = [];
    for (const llave of llaves) {
        const r = await caja.match(llave);
        if (!r) continue;
        const nombre = decodeURIComponent(r.headers.get('X-Nombre') || 'archivo');
        const tipo = r.headers.get('Content-Type') || '';
        lista.push(new File([await r.blob()], nombre, { type: tipo }));
    }
    await caches.delete('recibidos'); // no queda ninguna copia guardada

    if (!lista.length) {
        let motivo = `Llegaron ${llegada} archivos, pero se perdieron antes de abrirlos.`;
        if (llegada === 'get') motivo = 'El celular abrió la app sin entregarle el archivo.';
        if (llegada === 'error') motivo = `El archivo llegó, pero falló al guardarlo: ${detalle}`;
        if (llegada === '0') motivo = `La app se abrió desde Compartir, pero sin archivos (${detalle || 'sin detalle'}).`;
        alert(`⚠️ No se pudo recibir el archivo\n${motivo}\nCódigo: recibir=${llegada}`);
    }
    return lista;
}

// 2.10.1: reconoce PDF y fotos por su contenido (WhatsApp a veces los manda sin nombre ni tipo)
async function claseDeArchivo(f) {
    try {
        const b = new Uint8Array(await f.slice(0, 1024).arrayBuffer());
        const inicio = String.fromCharCode(...b);
        if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'foto';         // JPG
        if (inicio.startsWith('\x89PNG')) return 'foto';                             // PNG
        if (inicio.startsWith('RIFF') && inicio.slice(8, 12) === 'WEBP') return 'foto';
        if (inicio.includes('%PDF-')) return 'pdf';
    } catch (err) {
        console.error(err);
    }
    // Si el contenido no lo dice, por el tipo o el nombre (como antes)
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) return 'pdf';
    if ((f.type || '').startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(f.name)) return 'foto';
    return '';
}

// Va en la fila: primero se recupera el trabajo anterior y después entra lo recibido
enCola(async () => {
    let recibidos = [];
    try { recibidos = await leerRecibidos(); } catch (err) { console.error(err); }
    if (!recibidos.length) return;

    const clases = await Promise.all(recibidos.map(claseDeArchivo)); // 2.10.1: por contenido
    const pdfs = recibidos.filter((f, i) => clases[i] === 'pdf');
    let fotos = recibidos.filter((f, i) => clases[i] === 'foto');

    if (!pdfs.length && !fotos.length) {
        alert('Ese tipo de archivo no se puede abrir. Comparte fotos o PDF.');
        return;
    }

    // PDF: uno solo se muestra primero en vista previa (2.8); varios entran directo
    if (pdfs.length === 1) verPDFAntes(pdfs[0]);
    else pdfs.forEach(archivo => enCola(() => importarPDF(archivo)));

    // Fotos: igual que la Galería
    if (fotos.length > 20) {
        alert('Se pueden recibir hasta 20 fotos a la vez. Se tomarán las primeras 20.');
        fotos = fotos.slice(0, 20);
    }
    if (fotos.length === 1) {
        enCola(() => manejarFoto(fotos[0], true));
    } else if (fotos.length > 1) {
        const total = fotos.length;
        const resumen = { borrosas: 0 };
        fotos.forEach((archivo, i) =>
            enCola(() => manejarFoto(archivo, true, { numero: i + 1, total, resumen })));
        enCola(async () => {
            const b = resumen.borrosas;
            estado.textContent = b
                ? `⚠️ Se agregaron ${total} fotos. ${b === 1 ? '1 salió borrosa' : b + ' salieron borrosas'}: revisa las marcadas en amarillo`
                : `✅ Se agregaron ${total} fotos. Toca una para ajustar el recorte`;
        });
    }
});