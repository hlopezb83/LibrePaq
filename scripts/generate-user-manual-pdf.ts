import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT_DIR = process.cwd();
const OUTPUT_PDF = path.join(ROOT_DIR, 'docs', 'Manual_Usuario_LibrePaq_Pro.pdf');
const PUBLIC_PDF = path.join(ROOT_DIR, 'public', 'Manual_Usuario_LibrePaq_Pro.pdf');
const LOGO_PATH = path.join(ROOT_DIR, 'public', 'librepaq-app-logo-120.png');

function findBrowserExecutable(): string {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('No se encontró Chrome ni Edge instalado para generar el PDF.');
}

function loadLogoDataUri(): string {
  if (!fs.existsSync(LOGO_PATH)) return '';
  const buf = fs.readFileSync(LOGO_PATH);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

function buildManualHtml(logoDataUri: string): string {
  return `<!DOCTYPE html>
<html lang="es-MX">
<head>
<meta charset="UTF-8" />
<title>Manual de Usuario — LibrePaq Pro</title>
<style>
  @page {
    size: Letter;
    margin: 0.62in 0.54in 0.62in 0.54in;
    @top-left {
      content: 'LibrePaq Pro — Manual de Usuario';
      font-family: 'Segoe UI', Arial, sans-serif;
      font-size: 7.5pt;
      font-weight: 700;
      color: #0f172a;
      border-bottom: 0.5pt solid #e2e8f0;
      padding-bottom: 4pt;
      margin-bottom: 8pt;
      vertical-align: bottom;
    }
    @top-right {
      content: 'Contabilidad Electrónica SAT • CFDI 4.0 & Anexo 24';
      font-family: 'Segoe UI', Arial, sans-serif;
      font-size: 7.5pt;
      color: #64748b;
      border-bottom: 0.5pt solid #e2e8f0;
      padding-bottom: 4pt;
      margin-bottom: 8pt;
      vertical-align: bottom;
    }
    @bottom-left {
      content: 'librepaq.com • Horario Oficial del Centro de México (CDMX)';
      font-family: 'Segoe UI', Arial, sans-serif;
      font-size: 7.5pt;
      color: #64748b;
      border-top: 0.5pt solid #e2e8f0;
      padding-top: 4pt;
      margin-top: 8pt;
      vertical-align: top;
    }
    @bottom-right {
      content: 'Página ' counter(page) ' de ' counter(pages);
      font-family: 'Segoe UI', Arial, sans-serif;
      font-size: 7.5pt;
      color: #475569;
      font-weight: 600;
      border-top: 0.5pt solid #e2e8f0;
      padding-top: 4pt;
      margin-top: 8pt;
      vertical-align: top;
    }
  }
  @page :first {
    size: Letter;
    margin: 0;
    @top-left { content: none; }
    @top-right { content: none; }
    @bottom-left { content: none; }
    @bottom-right { content: none; }
  }

  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }

  body {
    margin: 0;
    padding: 0;
    font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif;
    color: #0f172a;
    font-size: 9.6pt;
    line-height: 1.5;
    background: #ffffff;
  }

  /* ===== PORTADA FULL-BLEED ===== */
  .cover {
    width: 8.5in;
    height: 11in;
    background: linear-gradient(155deg, #070d1a 0%, #0a1428 52%, #0f2347 100%);
    color: #f8fafc;
    position: relative;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 0.75in 0.72in 0.65in 0.72in;
    page-break-after: always;
  }
  .cover::before {
    content: '';
    position: absolute;
    top: -1.4in;
    right: -1.4in;
    width: 5.2in;
    height: 5.2in;
    border-radius: 50%;
    background: radial-gradient(circle, rgba(37, 99, 235, 0.28) 0%, rgba(14, 165, 233, 0.08) 45%, transparent 72%);
  }
  .cover::after {
    content: '';
    position: absolute;
    bottom: -1.6in;
    left: -1.2in;
    width: 4.8in;
    height: 4.8in;
    border-radius: 50%;
    background: radial-gradient(circle, rgba(16, 185, 129, 0.16) 0%, transparent 70%);
  }
  .cover-top, .cover-mid, .cover-bottom {
    position: relative;
    z-index: 2;
  }
  .cover-brand {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .cover-logo {
    width: 52px;
    height: 52px;
    border-radius: 14px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(148, 163, 184, 0.28);
    padding: 6px;
    object-fit: contain;
  }
  .brand-name {
    font-size: 20pt;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: #ffffff;
  }
  .brand-badge {
    display: inline-block;
    margin-left: 8px;
    padding: 2px 9px;
    border-radius: 999px;
    background: #2563eb;
    color: #ffffff;
    font-size: 8.5pt;
    font-weight: 700;
    letter-spacing: 0.08em;
    vertical-align: middle;
  }
  .brand-sub {
    font-size: 9pt;
    color: #94a3b8;
    margin-top: 2px;
  }
  .cover-pill {
    display: inline-block;
    padding: 5px 14px;
    border-radius: 999px;
    background: rgba(37, 99, 235, 0.22);
    border: 1px solid rgba(96, 165, 250, 0.45);
    color: #93c5fd;
    font-size: 8.5pt;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    margin-bottom: 18px;
  }
  .cover-title {
    font-size: 33pt;
    font-weight: 800;
    line-height: 1.12;
    letter-spacing: -0.025em;
    margin: 0 0 16px 0;
    color: #ffffff;
  }
  .cover-title span {
    color: #60a5fa;
  }
  .cover-desc {
    font-size: 11.3pt;
    line-height: 1.55;
    color: #cbd5e1;
    max-width: 6.3in;
    margin: 0 0 28px 0;
  }
  .cover-pillars {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 12px;
    margin-top: 8px;
  }
  .pillar {
    background: rgba(15, 23, 42, 0.72);
    border: 1px solid rgba(148, 163, 184, 0.22);
    border-radius: 12px;
    padding: 13px 15px;
  }
  .pillar-title {
    font-size: 9.5pt;
    font-weight: 700;
    color: #f8fafc;
    margin-bottom: 4px;
  }
  .pillar-text {
    font-size: 8.3pt;
    color: #94a3b8;
    line-height: 1.4;
  }
  .cover-footer {
    border-top: 1px solid rgba(148, 163, 184, 0.22);
    padding-top: 16px;
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    font-size: 8.5pt;
    color: #94a3b8;
  }
  .cover-footer strong {
    color: #e2e8f0;
  }

  /* ===== CONTENIDO ===== */
  .page-break {
    page-break-before: always;
  }

  .chapter-header {
    border-bottom: 2px solid #2563eb;
    padding-bottom: 5px;
    margin: 0 0 10px 0;
    break-after: avoid;
  }
  .chapter-kicker {
    font-size: 7.6pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: #2563eb;
    margin-bottom: 2px;
  }
  h1.chapter-title {
    font-size: 15.5pt;
    font-weight: 800;
    color: #0a1120;
    margin: 0;
    letter-spacing: -0.015em;
  }
  h2 {
    font-size: 10.9pt;
    font-weight: 700;
    color: #0f172a;
    margin: 11px 0 5px 0;
    break-after: avoid;
  }
  h3 {
    font-size: 9.6pt;
    font-weight: 700;
    color: #1e293b;
    margin: 9px 0 4px 0;
    break-after: avoid;
  }
  p {
    margin: 0 0 7px 0;
    color: #334155;
  }
  ul, ol {
    margin: 4px 0 9px 0;
    padding-left: 18px;
    color: #334155;
  }
  li {
    margin-bottom: 3.5px;
  }

  /* ===== ÍNDICE ===== */
  .toc-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 9px;
    margin-top: 10px;
  }
  .toc-card {
    border: 1px solid #e2e8f0;
    border-radius: 10px;
    padding: 9px 12px;
    background: #f8fafc;
    break-inside: avoid;
  }
  .toc-num {
    display: inline-block;
    font-size: 7.4pt;
    font-weight: 800;
    color: #2563eb;
    background: #dbeafe;
    padding: 1px 7px;
    border-radius: 999px;
    margin-bottom: 3px;
  }
  .toc-title {
    font-size: 9.4pt;
    font-weight: 700;
    color: #0f172a;
    margin-bottom: 2px;
  }
  .toc-desc {
    font-size: 8pt;
    color: #475569;
    line-height: 1.35;
  }

  /* ===== CALLOUTS & PASOS ===== */
  .callout {
    border-radius: 10px;
    padding: 8px 12px;
    margin: 7px 0 9px 0;
    font-size: 8.6pt;
    break-inside: avoid;
  }
  .callout-blue {
    background: #eff6ff;
    border-left: 4px solid #2563eb;
    color: #1e3a8a;
  }
  .callout-emerald {
    background: #ecfdf5;
    border-left: 4px solid #059669;
    color: #064e3b;
  }
  .callout-amber {
    background: #fffbeb;
    border-left: 4px solid #d97706;
    color: #78350f;
  }
  .callout-title {
    font-weight: 800;
    margin-bottom: 2px;
    font-size: 8.8pt;
  }

  .step-list {
    list-style: none;
    padding: 0;
    margin: 6px 0 9px 0;
  }
  .step-list li {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    padding: 6.5px 10px;
    border: 1px solid #e2e8f0;
    border-radius: 9px;
    background: #ffffff;
    margin-bottom: 5.5px;
    break-inside: avoid;
  }
  .step-num {
    flex-shrink: 0;
    width: 22px;
    height: 22px;
    border-radius: 6px;
    background: #0a1120;
    color: #ffffff;
    font-size: 8.5pt;
    font-weight: 800;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-top: 1px;
  }
  .step-body strong {
    color: #0f172a;
  }

  .card-grid-2 {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 9px;
    margin: 6px 0 9px 0;
  }
  .card-grid-3 {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
    margin: 6px 0 9px 0;
  }
  .info-card {
    border: 1px solid #cbd5e1;
    border-radius: 10px;
    padding: 8px 10.5px;
    background: #f8fafc;
    break-inside: avoid;
  }
  .info-card-title {
    font-size: 9.1pt;
    font-weight: 700;
    color: #0f172a;
    margin-bottom: 4px;
  }
  .info-card p {
    font-size: 8.3pt;
    margin: 0;
    color: #475569;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    margin: 6px 0 9px 0;
    font-size: 8.4pt;
  }
  thead th {
    background: #0f172a;
    color: #f8fafc;
    text-align: left;
    padding: 5.5px 8px;
    font-weight: 700;
    font-size: 7.8pt;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  thead th:first-child { border-top-left-radius: 6px; }
  thead th:last-child { border-top-right-radius: 6px; }
  tbody td {
    padding: 4.5px 8px;
    border-bottom: 1px solid #e2e8f0;
    vertical-align: top;
    color: #334155;
  }
  tbody tr:nth-child(even) {
    background: #f8fafc;
  }
  tr {
    break-inside: avoid;
  }

  kbd {
    display: inline-block;
    padding: 1px 5px;
    font-family: Consolas, 'Courier New', monospace;
    font-size: 7.9pt;
    font-weight: 700;
    color: #0f172a;
    background: #f1f5f9;
    border: 1px solid #cbd5e1;
    border-bottom-width: 2px;
    border-radius: 4px;
    white-space: nowrap;
  }
  code {
    font-family: Consolas, 'Courier New', monospace;
    font-size: 8.3pt;
    background: #f1f5f9;
    color: #1d4ed8;
    padding: 1px 4px;
    border-radius: 4px;
  }
  .badge {
    display: inline-block;
    padding: 1.5px 7px;
    border-radius: 999px;
    font-size: 7.4pt;
    font-weight: 700;
  }
  .badge-blue { background: #dbeafe; color: #1d4ed8; }
  .badge-emerald { background: #d1fae5; color: #047857; }
  .badge-amber { background: #fef3c7; color: #b45309; }
  .badge-slate { background: #e2e8f0; color: #334155; }

  .flow-strip {
    display: flex;
    align-items: stretch;
    gap: 6px;
    margin: 9px 0 12px 0;
    break-inside: avoid;
  }
  .flow-step {
    flex: 1;
    border: 1px solid #bfdbfe;
    background: #eff6ff;
    border-radius: 9px;
    padding: 8px 8px;
    text-align: center;
  }
  .flow-step-num {
    font-size: 7.4pt;
    font-weight: 800;
    color: #2563eb;
    text-transform: uppercase;
  }
  .flow-step-label {
    font-size: 8.5pt;
    font-weight: 700;
    color: #0f172a;
    margin: 2px 0;
  }
  .flow-step-sub {
    font-size: 7.4pt;
    color: #475569;
  }

  .checklist {
    list-style: none;
    padding: 0;
    margin: 4px 0 8px 0;
  }
  .checklist li {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 3.5px 8px;
    border-bottom: 1px dashed #e2e8f0;
    font-size: 8.4pt;
    break-inside: avoid;
  }
  .chk-box {
    width: 13px;
    height: 13px;
    border: 1.5px solid #2563eb;
    border-radius: 3px;
    flex-shrink: 0;
    margin-top: 2px;
  }
</style>
</head>
<body>

<!-- ==================== PORTADA ==================== -->
<section class="cover">
  <div class="cover-top">
    <div class="cover-brand">
      ${logoDataUri ? `<img src="${logoDataUri}" alt="LibrePaq Pro" class="cover-logo" />` : ''}
      <div>
        <div class="brand-name">LibrePaq <span class="brand-badge">PRO</span></div>
        <div class="brand-sub">Sistema Contable y Fiscal Inteligente en la Nube</div>
      </div>
    </div>
  </div>

  <div class="cover-mid">
    <div class="cover-pill">Guía Práctica de Inicio y Operación</div>
    <h1 class="cover-title">Manual de Usuario<br /><span>LibrePaq Pro</span></h1>
    <p class="cover-desc">
      Todo lo que necesitas para operar tu despacho contable, empresas PyME o contribuyentes RESICO:
      descarga masiva y programada del SAT con aviso por correo, Auto-Póliza y plantillas, conciliación
      bancaria IA (1:1, Varios a 1 y N:M), DIOT 54 campos, Guía DyP Día 17, Amarre 3-Vías, 4 Estados NIF,
      Auxiliares, los 5 XML Anexo 24 v1.3, Monitor Despacho (Alt+8), Portal Cliente y Régimen 605.
    </p>

    <div class="cover-pillars">
      <div class="pillar">
        <div class="pillar-title">1. Alta CSF/XML, CONTPAQi® y Monitor</div>
        <div class="pillar-text">Crea empresas desde CSF o CFDI 4.0, migra catálogo y pólizas PL.xml/TXT desde CONTPAQi® en 3 pasos y supervisa todo en Alt+8.</div>
      </div>
      <div class="pillar">
        <div class="pillar-title">2. Bóveda ADD, Auto-Sync SAT y 3-Vías</div>
        <div class="pillar-text">Descarga programada con aviso por correo, revalidación SAT &lt;24 h, Metadata .txt, 69-B, TC DOF y Amarre 3-Vías.</div>
      </div>
      <div class="pillar">
        <div class="pillar-title">3. Bancos IA (N:M), DIOT 54 y Nómina</div>
        <div class="pillar-text">PDF con IA y CSV mapeado, pólizas desde banco, conciliación N:M, DIOT 2025/2026, Activos/Bajas, CxC/CxP y Nómina/ISN.</div>
      </div>
      <div class="pillar">
        <div class="pillar-title">4. NIF, Anexo 24, Guía DyP y 605</div>
        <div class="pillar-text">4 Estados NIF + 12 col, Auxiliares, 5 XML Anexo 24 con XSD, Guía DyP Día 17, Portal Cliente y Declaración Anual (incl. 605).</div>
      </div>
    </div>
  </div>

  <div class="cover-bottom">
    <div class="cover-footer">
      <div>
        <strong>Edición Diciembre 2026 • Actualizada</strong> • Plataforma Web Multi-RFC<br />
        Normativa SAT: CFDI 4.0 • Pagos 2.0 • Nómina 1.2 • Anexo 24 • Art. 20 CFF y Art. 151/152 LISR
      </div>
      <div style="text-align: right;">
        <strong>librepaq.com</strong><br />
        Horario Oficial del Centro de México (CDMX)
      </div>
    </div>
  </div>
</section>

<!-- ==================== ÍNDICE Y VISIÓN GENERAL ==================== -->
<div class="chapter-header">
  <div class="chapter-kicker">Mapa del Manual</div>
  <h1 class="chapter-title">Contenido y Ruta Recomendada de Aprendizaje</h1>
</div>

<p>
  Este manual está diseñado para contadores, auxiliares y dueños de negocio que inician en <strong>LibrePaq Pro</strong>.
  Sigue los capítulos en orden para configurar tu primera empresa, descargar tus CFDIs y emitir tus primeros reportes en menos de 15 minutos.
</p>

<div class="toc-grid">
  <div class="toc-card">
    <div class="toc-num">Capítulo 1</div>
    <div class="toc-title">Registro, Acceso y los 8 Módulos</div>
    <div class="toc-desc">Creación de cuenta, alcance contable, multi-RFC, periodos P01–P13, candado SAT y mapa Alt+1..Alt+8.</div>
  </div>
  <div class="toc-card">
    <div class="toc-num">Capítulo 2</div>
    <div class="toc-title">Alta de Empresa y Migración CONTPAQi®</div>
    <div class="toc-desc">Asistente de 5 pasos (CSF PDF/XML) y migración CONTPAQi® en 3 pasos (catálogo, pólizas PL.xml/TXT y cuadre).</div>
  </div>
  <div class="toc-card">
    <div class="toc-num">Capítulo 3</div>
    <div class="toc-title">Tablero Fiscal, Amarre 3-Vías y Portal Cliente</div>
    <div class="toc-desc">KPIs, ciclo de cierre multi-banco, cruce ADD ↔ Libros ↔ DIOT y vista ejecutiva Cliente (Solo lectura).</div>
  </div>
  <div class="toc-card">
    <div class="toc-num">Capítulo 4</div>
    <div class="toc-title">Bóveda Digital (ADD) y Vigilancia SAT</div>
    <div class="toc-desc">Descarga automática con aviso por correo, revalidación &lt;24 h, Metadata .txt, 69-B, TC DOF y exportación .zip/Excel.</div>
  </div>
  <div class="toc-card">
    <div class="toc-num">Capítulo 5</div>
    <div class="toc-title">Auto-Póliza, Plantillas, Aprobación y Pólizas</div>
    <div class="toc-desc">Reglas por RFC/801, pre-pólizas, importación masiva, aprobación (Borrador → Revisada → Aprobada), P13 y Asamblea P01.</div>
  </div>
  <div class="toc-card">
    <div class="toc-num">Capítulo 6</div>
    <div class="toc-title">Catálogo Anexo 24, Reclasificación y Mayor</div>
    <div class="toc-desc">Árbol SAT, importación CSV/TXT/XML, reclasificación masiva de movimientos y Libro Mayor instantáneo.</div>
  </div>
  <div class="toc-card">
    <div class="toc-num">Capítulo 7</div>
    <div class="toc-title">Bancos, DIOT 54 Campos, Nómina y Día 17</div>
    <div class="toc-desc">PDF con IA, conciliación N:M y pólizas desde banco, DIOT 2025/2026, Activos/Bajas, CxC/CxP, Nómina/ISN, Inventario y Guía DyP.</div>
  </div>
  <div class="toc-card">
    <div class="toc-num">Capítulo 8</div>
    <div class="toc-title">Estados NIF, Auxiliares, Anexo 24, Anual y 605</div>
    <div class="toc-desc">4 Estados NIF + 12 col, Auxiliares/Diario, 5 XML Anexo 24 con validador XSD, Dossier, Declaración Anual y Régimen 605.</div>
  </div>
  <div class="toc-card">
    <div class="toc-num">Capítulo 9</div>
    <div class="toc-title">Monitor Despacho, Configuración, Equipo y Respaldos</div>
    <div class="toc-desc">Semáforo multi-cliente (Alt+8), Segmentos de Negocio, e.firma automática, roles/bitácora y respaldos JSON.</div>
  </div>
  <div class="toc-card">
    <div class="toc-num">Capítulo 10</div>
    <div class="toc-title">Atajos de Teclado y Listas de Verificación</div>
    <div class="toc-desc">Tabla maestra (Alt+1..8, Ctrl+S, ?, Ctrl+D, +/-) y checklists de arranque y cierre mensual.</div>
  </div>
</div>

<h2>Flujo de Trabajo Mensual en LibrePaq Pro</h2>
<div class="flow-strip">
  <div class="flow-step">
    <div class="flow-step-num">Paso 1</div>
    <div class="flow-step-label">Descarga / Carga</div>
    <div class="flow-step-sub">XML CFDI 4.0 al ADD</div>
  </div>
  <div class="flow-step">
    <div class="flow-step-num">Paso 2</div>
    <div class="flow-step-label">Auto-Póliza</div>
    <div class="flow-step-sub">Contabilización cuadrada</div>
  </div>
  <div class="flow-step">
    <div class="flow-step-num">Paso 3</div>
    <div class="flow-step-label">Bancos y DIOT</div>
    <div class="flow-step-sub">Conciliación y proveedores</div>
  </div>
  <div class="flow-step">
    <div class="flow-step-num">Paso 4</div>
    <div class="flow-step-label">Cédula Día 17</div>
    <div class="flow-step-sub">Determinación ISR e IVA</div>
  </div>
  <div class="flow-step">
    <div class="flow-step-num">Paso 5</div>
    <div class="flow-step-label">Reportes y Cierre</div>
    <div class="flow-step-sub">Anexo 24, Excel y Candado</div>
  </div>
</div>

<!-- ==================== CAPÍTULO 1 ==================== -->
<div class="page-break"></div>
<div class="chapter-header" style="margin-bottom: 6px; padding-bottom: 4px;">
  <div class="chapter-kicker">Capítulo 1</div>
  <h1 class="chapter-title" style="font-size: 14.5pt;">Registro, Acceso y Conceptos Clave</h1>
</div>

<h2 style="margin: 5px 0 3px 0; font-size: 10pt;">1.1 Creación de Cuenta e Inicio de Sesión</h2>
<p style="font-size: 8.4pt; margin-bottom: 4px; line-height: 1.38;">
  Ingresa a <strong>https://librepaq.com</strong> desde cualquier navegador moderno (Chrome, Edge, Safari o Firefox). Funciona directo en la nube desde Windows, Mac o móvil, sin instalaciones ni servidores locales.
</p>
<ol class="step-list" style="margin: 3px 0 5px 0;">
  <li style="padding: 4px 8px; margin-bottom: 3px; font-size: 8.1pt; line-height: 1.34;">
    <div class="step-num" style="width: 18px; height: 18px; font-size: 7.5pt; margin-top: 1px;">1</div>
    <div class="step-body"><strong>Elige tu método de acceso:</strong> haz clic en <em>Iniciar Sesión / Crear Cuenta</em>. Accede en un clic con <strong>Continuar con Google</strong> o regístrate con tu correo electrónico y contraseña.</div>
  </li>
  <li style="padding: 4px 8px; margin-bottom: 3px; font-size: 8.1pt; line-height: 1.34;">
    <div class="step-num" style="width: 18px; height: 18px; font-size: 7.5pt; margin-top: 1px;">2</div>
    <div class="step-body"><strong>Confirma tu correo (registro tradicional):</strong> si te registraste con correo y contraseña, abre el enlace de confirmación en tu bandeja de entrada para activar tu despacho en la nube.</div>
  </li>
  <li style="padding: 4px 8px; margin-bottom: 0; font-size: 8.1pt; line-height: 1.34;">
    <div class="step-num" style="width: 18px; height: 18px; font-size: 7.5pt; margin-top: 1px;">3</div>
    <div class="step-body"><strong>Recuperación segura:</strong> si olvidas tu contraseña, usa <em>¿Olvidaste tu contraseña?</em> dentro de la ventana de acceso para recibir un enlace de restablecimiento.</div>
  </li>
</ol>

<h2 style="margin: 6px 0 3px 0; font-size: 10pt;">1.2 Entorno Multi-RFC, Periodos y Alcance Contable</h2>
<div class="card-grid-3" style="margin: 3px 0 4px 0; gap: 6px;">
  <div class="info-card" style="padding: 5.5px 8px;">
    <div class="info-card-title" style="font-size: 8.2pt; margin-bottom: 2px;">Despacho Multi-RFC (<kbd>Ctrl</kbd>+<kbd>E</kbd>)</div>
    <p style="font-size: 7.5pt; line-height: 1.3;">Administra múltiples personas físicas o morales bajo una sola cuenta. Cada empresa mantiene su bóveda, catálogo, pólizas y bancos aislados.</p>
  </div>
  <div class="info-card" style="padding: 5.5px 8px;">
    <div class="info-card-title" style="font-size: 8.2pt; margin-bottom: 2px;">Periodos P01–P12 y P13</div>
    <p style="font-size: 7.5pt; line-height: 1.3;">Cambia de mes desde la barra superior o con <kbd>Alt</kbd>+<kbd>[</kbd> y <kbd>Alt</kbd>+<kbd>]</kbd>. Incluye <strong>Periodo 13</strong> para el cierre anual del ejercicio.</p>
  </div>
  <div class="info-card" style="padding: 5.5px 8px;">
    <div class="info-card-title" style="font-size: 8.2pt; margin-bottom: 2px;">Horario Oficial CDMX</div>
    <p style="font-size: 7.5pt; line-height: 1.3;">Todas las fechas calendario, vencimientos del Día 17 y rangos de descarga SAT operan sobre el <strong>Horario del Centro de México (CDMX)</strong>.</p>
  </div>
</div>
<div class="callout callout-emerald" style="margin: 3px 0 5px 0; padding: 5px 9px; font-size: 7.6pt; line-height: 1.32;">
  <div class="callout-title" style="font-size: 7.9pt; margin-bottom: 1px;">Alcance Contable-Fiscal de LibrePaq Pro</div>
  LibrePaq integra, contabiliza y audita los <strong>CFDIs 4.0 ya timbrados</strong> (descargados automáticamente del SAT con tu e.firma o emitidos en el facturador o sistema de nómina de la empresa), sin requerir servidores locales ni VPN. No sustituye al PAC emisor de facturas, al cálculo laboral de prenómina/SUA ni al kardex de almacén por SKU.
</div>

<h2 style="margin: 5px 0 2px 0; font-size: 10pt;">1.3 Mapa de los 8 Módulos Principales</h2>
<table style="margin: 2px 0 5px 0; font-size: 7.4pt; line-height: 1.28;">
  <thead>
    <tr>
      <th style="width: 11%; padding: 3px 6px; font-size: 7.1pt;">Atajo</th>
      <th style="width: 25%; padding: 3px 6px; font-size: 7.1pt;">Módulo</th>
      <th style="padding: 3px 6px; font-size: 7.1pt;">Función Principal</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td style="padding: 2.3px 6px;"><kbd>Alt</kbd>+<kbd>1</kbd></td>
      <td style="padding: 2.3px 6px;"><strong>Tablero Fiscal</strong></td>
      <td style="padding: 2.3px 6px;">KPIs del mes, ruta de arranque, ciclo de cierre multi-banco, Amarre 3-Vías y Portal Cliente.</td>
    </tr>
    <tr>
      <td style="padding: 2.3px 6px;"><kbd>Alt</kbd>+<kbd>2</kbd></td>
      <td style="padding: 2.3px 6px;"><strong>Bóveda Digital (ADD)</strong></td>
      <td style="padding: 2.3px 6px;">Descarga masiva y programada SAT, revalidación &lt;24 h, Metadata .txt, Padrón 69-B y Auto-Póliza.</td>
    </tr>
    <tr>
      <td style="padding: 2.3px 6px;"><kbd>Alt</kbd>+<kbd>3</kbd></td>
      <td style="padding: 2.3px 6px;"><strong>Pólizas Contables</strong></td>
      <td style="padding: 2.3px 6px;">Ingresos, Egresos, Diario y P13, plantillas, importación masiva, aprobación, Asamblea P01 y No Deducibles (801).</td>
    </tr>
    <tr>
      <td style="padding: 2.3px 6px;"><kbd>Alt</kbd>+<kbd>4</kbd></td>
      <td style="padding: 2.3px 6px;"><strong>Catálogo de Cuentas</strong></td>
      <td style="padding: 2.3px 6px;">Árbol Anexo 24, importación CSV/TXT/XML, reclasificación masiva de movimientos y Libro Mayor.</td>
    </tr>
    <tr>
      <td style="padding: 2.3px 6px;"><kbd>Alt</kbd>+<kbd>5</kbd></td>
      <td style="padding: 2.3px 6px;"><strong>Bancos, DIOT y Fiscal</strong></td>
      <td style="padding: 2.3px 6px;">Conciliación IA (1:1, Varios a 1, N:M), DIOT 54 campos, 69-B, Activos/Bajas, Día 17 (Guía DyP), CxC/CxP, Nómina e Inventario.</td>
    </tr>
    <tr>
      <td style="padding: 2.3px 6px;"><kbd>Alt</kbd>+<kbd>6</kbd></td>
      <td style="padding: 2.3px 6px;"><strong>Estados Financieros</strong></td>
      <td style="padding: 2.3px 6px;">4 Estados NIF + 12 col, Auxiliares y Diario General, 5 XML Anexo 24 (XSD), Dossier y Declaración Anual.</td>
    </tr>
    <tr>
      <td style="padding: 2.3px 6px;"><kbd>Alt</kbd>+<kbd>7</kbd></td>
      <td style="padding: 2.3px 6px;"><strong>Configuración y Empresa</strong></td>
      <td style="padding: 2.3px 6px;">Directorio multi-RFC, Empresa y Reglas (incl. Segmentos), e.firma automática, Día 17, Respaldos/CONTPAQi® y Equipo.</td>
    </tr>
    <tr>
      <td style="padding: 2.3px 6px;"><kbd>Alt</kbd>+<kbd>8</kbd></td>
      <td style="padding: 2.3px 6px;"><strong>Monitor Despacho</strong></td>
      <td style="padding: 2.3px 6px;">Tablero semáforo multi-cliente del despacho: cierre mensual, CFDIs pendientes, alertas EFOS 69-B, bancos, impuestos Día 17 y vigencia de e.firma por RFC.</td>
    </tr>
  </tbody>
</table>

<div class="callout callout-blue" style="margin: 4px 0 0 0; padding: 5.5px 9px; font-size: 7.7pt; line-height: 1.34;">
  <div class="callout-title" style="font-size: 8pt; margin-bottom: 1px;">Consejo de Productividad: Buscador Rápido (<kbd>Ctrl</kbd>+<kbd>K</kbd>), Candado y Portal Cliente (Solo Lectura)</div>
  Presiona <kbd>Ctrl</kbd>+<kbd>K</kbd> en cualquier pantalla para buscar cuentas, saltar entre módulos o ejecutar acciones sin soltar el teclado. Activa el <strong>Candado de Periodo</strong> desde la cabecera o en <em>Configuración y Empresa</em> al cerrar un mes ante el SAT. Si ingresas con rol <strong>Cliente (Solo lectura)</strong>, verás el aviso superior y accederás al portal ejecutivo de consulta sin riesgo de alterar la contabilidad.
</div>

<!-- ==================== CAPÍTULO 2 ==================== -->
<div class="page-break"></div>
<div class="chapter-header">
  <div class="chapter-kicker">Capítulo 2</div>
  <h1 class="chapter-title">Alta de tu Primera Empresa Fiscal (Asistente de 5 Pasos)</h1>
</div>

<p>
  Al ingresar por primera vez con tu cuenta nueva, verás la pantalla de bienvenida para registrar tu primera empresa fiscal. También puedes agregar más empresas en cualquier momento desde el selector de empresa (<kbd>Ctrl</kbd>+<kbd>E</kbd>) o desde <strong>Configuración y Empresa → 1. Directorio</strong>.
</p>

<ol class="step-list">
  <li>
    <div class="step-num">1</div>
    <div class="step-body">
      <strong>Paso 1 — Identidad SAT (Alta Manual, CSF PDF o XML CFDI):</strong><br />
      Puedes teclear los datos manualmente o acelerar el registro arrastrando tu <strong>Constancia de Situación Fiscal (PDF)</strong> o cualquier <strong>factura XML CFDI 4.0</strong> de la empresa. LibrePaq extraerá automáticamente el <strong>RFC</strong> (con verificación automática del dígito verificador SAT), <strong>Razón Social</strong>, <strong>Tipo de Persona</strong> (Moral o Física), <strong>Régimen Fiscal SAT</strong> y <strong>Código Postal</strong>. Define el <em>Ejercicio</em> y <em>Periodo</em> inicial.<br />
      <span class="badge badge-emerald">Atajo</span> Si deseas empezar de inmediato, haz clic en <strong>Creación Rápida</strong> desde este mismo paso; podrás ajustar bancos y e.firma después.
    </div>
  </li>
  <li>
    <div class="step-num">2</div>
    <div class="step-body">
      <strong>Paso 2 — Catálogo Contable Anexo 24 o Simplificado RESICO:</strong><br />
      Selecciona el <strong>Catálogo General SAT Anexo 24</strong> (PyMEs y Régimen General) o el <strong>Catálogo Simplificado RESICO / Servicios</strong> (optimizado para flujo de efectivo, retención 1.25% y operación ágil). Todas las cuentas ya incluyen su <strong>Código Agrupador SAT</strong> y naturaleza contable listos para emitir Anexo 24 y automatizar pólizas.
    </div>
  </li>
  <li>
    <div class="step-num">3</div>
    <div class="step-body">
      <strong>Paso 3 — Tesorería y Cuenta Bancaria Inicial (Opcional):</strong><br />
      Captura el nombre del banco, número de cuenta o CLABE y el saldo inicial. Si marcas la casilla <strong>Generar Póliza de Apertura</strong>, el sistema registrará automáticamente el asiento contable de apertura cuadrado.
    </div>
  </li>
  <li>
    <div class="step-num">4</div>
    <div class="step-body">
      <strong>Paso 4 — Vinculación de e.firma / FIEL (Opcional):</strong><br />
      Sube tus archivos <code>.cer</code>, <code>.key</code> y contraseña para habilitar la <strong>Descarga Masiva directa del SAT</strong>. El sistema verifica matemáticamente que el certificado y la llave coincidan y resguarda tu contraseña y llave de forma cifrada y segura. Si no tienes los archivos a la mano, selecciona omitir y cárgala después en <em>Configuración y Empresa → 3. e.Firma / SAT</em>.
    </div>
  </li>
  <li>
    <div class="step-num">5</div>
    <div class="step-body">
      <strong>Paso 5 — Revisión Final y Creación:</strong><br />
      Verifica el resumen de identidad fiscal, catálogo y periodo de inicio, y confirma. En segundos se creará el entorno contable de tu empresa y entrarás al <strong>Tablero Fiscal</strong>.
    </div>
  </li>
</ol>

<div class="callout callout-amber">
  <div class="callout-title">Validación de RFC, Régimen Fiscal y Migración CONTPAQi® en 3 Pasos</div>
  Seleccionar correctamente si la empresa es <strong>Persona Moral (ej. 601 General de Ley, 626 RESICO PM)</strong> o <strong>Persona Física (ej. 612 Actividades Empresariales, 626 RESICO PF)</strong> determina el cálculo automático del ISR provisional en la Cédula del Día 17. Si el RFC corresponde a <strong>Régimen 605 (Sueldos y Salarios)</strong>, LibrePaq activa automáticamente la interfaz simplificada de Declaración Anual. ¿Vienes de <strong>CONTPAQi®</strong>? Desde <em>Configuración y Empresa → 5. Respaldos</em> abre el <strong>Asistente de Migración CONTPAQi® (3 pasos)</strong>: <strong>1)</strong> Catálogo y saldos iniciales (<code>TXT</code>, <code>CSV</code> o XML Anexo 24 <code>CT</code>/<code>BN</code>), <strong>2)</strong> Histórico de pólizas (<code>PL.xml</code> o <code>TXT</code>) conservando los UUIDs CFDI asociados, y <strong>3)</strong> Validación automática de cuadre de balanza.
</div>

<!-- ==================== CAPÍTULO 3 ==================== -->
<div class="page-break"></div>
<div class="chapter-header">
  <div class="chapter-kicker">Capítulo 3</div>
  <h1 class="chapter-title">Tablero Fiscal (<kbd>Alt</kbd>+<kbd>1</kbd>) y Ciclo de Cierre Mensual</h1>
</div>

<p>
  El <strong>Tablero Fiscal</strong> es tu centro de mando para supervisar la salud financiera y el avance del cierre del mes activo sin navegar por múltiples pantallas.
</p>

<h2>3.1 Componentes Principales del Tablero</h2>
<div class="card-grid-2">
  <div class="info-card">
    <div class="info-card-title">Indicadores Clave del Periodo</div>
    <p>Muestra en tiempo real <strong>Ingresos del periodo</strong>, <strong>Egresos / Costos</strong>, <strong>Utilidad Operativa y Margen %</strong>, <strong>Saldo en Bancos</strong> y el contador de <strong>CFDIs pendientes por contabilizar</strong>. Haz clic en cualquier cifra clave para consultar su auxiliar de Libro Mayor.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Ruta de Arranque y Auditoría Rápida</div>
    <p>Cuando la empresa es nueva, la <strong>Ruta de Arranque Guiada</strong> te lleva paso a paso desde la carga de tus primeros XML hasta tu primera balanza. La barra de auditoría resalta pendientes críticos antes de declarar.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Ciclo de Cierre Mensual</div>
    <p>Evalúa automáticamente los controles clave del mes: balanza cuadrada, CFDIs contabilizados, conciliación bancaria y determinación fiscal, indicando el porcentaje de avance del cierre.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Tendencia y Acceso a Entregables</div>
    <p>Visualiza la evolución mensual de ingresos vs. gastos, revisa las pólizas recientes del periodo y abre el panel de <strong>Entregables Ejecutivos</strong> en 1 clic desde el encabezado.</p>
  </div>
</div>

<h2>3.2 Cómo Interpretar el Avance de Cierre y el Amarre 3-Vías</h2>
<table style="font-size: 8.2pt;">
  <thead>
    <tr>
      <th style="width: 30%;">Control Supervisado</th>
      <th>Qué valida automáticamente LibrePaq Pro</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>Bóveda ADD sin pendientes</strong></td>
      <td>Que todos los CFDIs Emitidos y Recibidos de Ingreso/Egreso del mes tengan póliza contable asociada (excluyendo traslados en $0.00 y cancelados).</td>
    </tr>
    <tr>
      <td><strong>Partida Doble y Balanza</strong></td>
      <td>Que la suma total de cargos y abonos de todas las pólizas del periodo mantenga diferencia exacta de <code>$0.00</code>.</td>
    </tr>
    <tr>
      <td><strong>Conciliación Bancaria (102*)</strong></td>
      <td>Audita <strong>todas las cuentas bancarias afectables (<code>102*</code>)</strong> verificando que los movimientos cargados en CSV o PDF del mes estén empatados contra pólizas de bancos.</td>
    </tr>
    <tr>
      <td><strong>Provisión Fiscal Día 17</strong></td>
      <td>Que la determinación de ISR provisional e IVA definitivo se haya revisado y provisionado antes del vencimiento legal.</td>
    </tr>
    <tr>
      <td><strong>Amarre Integral 3-Vías (ADD ↔ Libros ↔ DIOT)</strong></td>
      <td>Cruza automáticamente ingresos, gastos e IVA entre Bóveda ADD, Balanza/Pólizas y DIOT para detectar antes de declarar IVA manual sin CFDI, CFDIs cancelados con póliza viva, proveedores 69-B definitivos o desfases de periodo.</td>
    </tr>
  </tbody>
</table>

<div class="card-grid-2" style="margin-top: 8px;">
  <div class="callout callout-blue" style="margin: 0;">
    <div class="callout-title">Acceso Directo a Póliza Automática y Auxiliares</div>
    Desde el propio Tablero puedes contabilizar facturas pendientes de forma individual o en lote sin cambiar de módulo, o hacer clic sobre las pólizas recientes para auditar sus cargos y abonos en el acto.
  </div>
  <div class="callout callout-emerald" style="margin: 0;">
    <div class="callout-title">Portal Ejecutivo para Cliente (Solo Lectura)</div>
    Al invitar al dueño de la PyME con rol <strong>Cliente (Solo lectura)</strong>, el Tablero le muestra KPIs del mes, gráfica anual, descarga del Dossier y 5 accesos directos: <em>Estado de Resultados</em>, <em>Balance General</em>, <em>Flujos y Capital NIF</em>, <em>Cartera CxC/CxP</em> y <em>Cédula Día 17</em>.
  </div>
</div>

<!-- ==================== CAPÍTULO 4 ==================== -->
<div class="page-break"></div>
<div class="chapter-header">
  <div class="chapter-kicker">Capítulo 4</div>
  <h1 class="chapter-title">Bóveda Digital (ADD) y Descarga Masiva SAT (<kbd>Alt</kbd>+<kbd>2</kbd>)</h1>
</div>

<p>
  El módulo <strong>Bóveda Digital (ADD)</strong> centraliza todos los comprobantes <strong>CFDI 4.0</strong> (Ingresos, Egresos/Notas de Crédito, Complementos de Pagos 2.0, Nómina 1.2 y Traslados) y los conecta directamente con tu contabilidad y validaciones fiscales ante el SAT.
</p>

<h2>4.1 Dos Formas de Alimentar tu Bóveda ADD</h2>
<div class="card-grid-2">
  <div class="info-card">
    <div class="info-card-title">A. Carga Manual (<kbd>Alt</kbd>+<kbd>U</kbd>), Extranjeros (<kbd>Alt</kbd>+<kbd>S</kbd>) y Exportación</div>
    <p>Arrastra <code>.xml</code> o <code>.zip</code> (<kbd>Alt</kbd>+<kbd>U</kbd>) o registra comprobantes sin CFDI (<kbd>Alt</kbd>+<kbd>S</kbd>: <em>Extranjero</em> o <em>Gasto Sin CFDI</em>) con sugerencia automática del <strong>Tipo de Cambio DOF</strong>. Exporta en 1 clic los comprobantes filtrados con <strong>Exportar Excel</strong> o <strong>Descargar XML (<code>.zip</code>)</strong>.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">B. Descarga SAT Bajo Demanda y Automática por Correo</div>
    <p>Solicita descargas de <em>Recibidos</em>, <em>Emitidos</em> o <strong>Ambos</strong> con tu e.firma. Además, activa la <strong>Descarga Automática SAT</strong> (<em>Semanal + Cierre de mes</em>, <em>Quincenal</em> o <em>Diaria</em>): consulta días cerrados respetando candados de periodo y envía <strong>aviso automático por correo</strong> cuando llegan nuevos XMLs.</p>
  </div>
</div>

<div class="callout callout-emerald" style="padding: 7px 11px;">
  <div class="callout-title">Fecha Efectiva (REP / Nómina) y Exclusión de CFDI Bancarios Neto $0.00</div>
  Los <strong>Complementos de Pago (Tipo P)</strong> y <strong>Nóminas (Tipo N)</strong> se clasifican automáticamente en el periodo de su <strong>fecha real de pago (<code>fechaPago</code>)</strong> tanto en el Tablero Fiscal como en la Bóveda ADD. Además, los CFDIs bancarios con neto <code>$0.00</code> y los recibos de nómina recibidos se excluyen de <em>Por Contabilizar</em> para evitar falsos pendientes.
</div>

<h2>4.2 Vigilancia SAT (&lt;24 h), Metadata .txt, Padrón 69-B y Visor CFDI 4.0</h2>
<ul style="font-size: 8.8pt; line-height: 1.44; margin-bottom: 7px;">
  <li><strong>Revalidación continua de vigencia SAT y Validar en Lote:</strong> además de <strong>Validar SAT en Lote</strong> y el botón <strong>Localizar cancelado</strong>, la nube revalida continuamente tus CFDI (el cierre de periodo verifica evidencia SAT reciente <strong>&lt; 24 h</strong> sin discrepancias pendientes). Los CFDIs <code>CANCELADO</code> o de Traslado (<code>T</code>) quedan bloqueados contra contabilización accidental.</li>
  <li><strong>Conciliar Metadata SAT (<code>.txt</code>):</strong> audita en modo solo lectura archivos oficiales de metadatos del SAT contra tu Bóveda ADD para detectar comprobantes faltantes o cambios de estatus antes de declarar.</li>
  <li><strong>Padrón 69-B completo en la nube:</strong> cada RFC emisor o receptor se cruza automáticamente contra el padrón oficial del <strong>Artículo 69-B del CFF (EFOS)</strong>, mostrando alertas preventivas en la tabla, en la vista previa y al contabilizar.</li>
  <li><strong>Visor CFDI 4.0 y teclado rápido:</strong> abre la vista previa para validar dígito verificador del RFC, detalle XML, <strong>Sello Digital real</strong> o consultar en el SAT. Filtra por periodo, tipo o método (<code>PUE</code>/<code>PPD</code>), busca con <kbd>/</kbd> o <kbd>Alt</kbd>+<kbd>F</kbd>, selecciona filas con <kbd>Espacio</kbd> / <kbd>Shift</kbd>+<kbd>Espacio</kbd> y abre el visor con <kbd>Enter</kbd>.</li>
</ul>

<h2>4.3 Auto-Póliza en 1 Clic o en Lote</h2>
<ol class="step-list">
  <li>
    <div class="step-num">1</div>
    <div class="step-body"><strong>Contabilización individual:</strong> haz clic en <em>Contabilizar</em> en cualquier CFDI pendiente. La vista previa valida <strong>Sumas Iguales Verificadas</strong> en tiempo real, te permite ajustar cuentas y porcentaje deducible (<code>801</code>) y aplica los cambios de inmediato al confirmar.</div>
  </li>
  <li>
    <div class="step-num">2</div>
    <div class="step-body"><strong>Contabilización masiva en lote con previsualización y segmentos:</strong> marca múltiples comprobantes pendientes, previsualiza los asientos agrupados (por CFDI o por periodo), asigna un <strong>Segmento de Negocio</strong> opcional y ejecútalos en lote aplicando tus <strong>reglas contables y % deducible (801)</strong>. LibrePaq procesa automáticamente <strong>moneda extranjera (USD/EUR)</strong>, <strong>Nómina 1.2</strong> y <strong>Complementos de Pago 2.0</strong>.</div>
  </li>
</ol>

<!-- ==================== CAPÍTULO 5 ==================== -->
<div class="page-break"></div>
<div class="chapter-header">
  <div class="chapter-kicker">Capítulo 5</div>
  <h1 class="chapter-title">Auto-Póliza Inteligente, Reglas Aprendidas y Pólizas (<kbd>Alt</kbd>+<kbd>3</kbd>)</h1>
</div>

<p>
  Combina la automatización de <strong>reglas contables aprendidas</strong> con la captura ergonómica de <strong>Pólizas Contables</strong> (<em>Ingreso</em>, <em>Egreso</em>, <em>Diario</em> y <em>Periodo 13 de Cierre</em>). El sistema impide guardar pólizas descuadradas, asegurando equilibrio estricto (<em>Debe = Haber</em>).
</p>

<h2>5.1 Reglas Aprendidas por RFC / ClaveProdServ y No Deducibles (801)</h2>
<div class="card-grid-2" style="margin: 4px 0 7px 0;">
  <div class="info-card" style="padding: 7px 9.5px;">
    <div class="info-card-title">Reglas Recordadas por RFC y ClaveProdServ</div>
    <p>Al contabilizar un CFDI en la Bóveda ADD, activa <strong>Recordar regla contable para este RFC</strong> para automatizar facturas futuras. También puedes crear y priorizar reglas desde <em>Configuración y Empresa → 2. Empresa y Reglas</em>.</p>
  </div>
  <div class="info-card" style="padding: 7px 9.5px;">
    <div class="info-card-title">División Automática a No Deducibles (801)</div>
    <p>En gastos parcialmente deducibles (<strong>Art. 28 LISR</strong>), elige el <strong>% Deducible</strong> (<code>100%</code>, <code>50%</code>, <code>25%</code>, <code>10%</code> o <code>0%</code>). El reparto se refleja en la vista previa y se aplica al contabilizar (incluso sin guardar regla permanente).</p>
  </div>
</div>

<h2 style="margin: 8px 0 4px 0;">5.2 Captura Manual de Póliza Paso a Paso (Sin Soltar el Teclado)</h2>
<ol class="step-list" style="margin: 4px 0 7px 0;">
  <li style="padding: 5.5px 9px; margin-bottom: 4px;">
    <div class="step-num" style="width: 20px; height: 20px; font-size: 8pt;">1</div>
    <div class="step-body"><strong>Abre el editor (<kbd>Alt</kbd>+<kbd>N</kbd> o <kbd>Insert</kbd>):</strong> elige tipo de póliza, fecha dentro del periodo activo y concepto. El folio consecutivo se asigna automáticamente.</div>
  </li>
  <li style="padding: 5.5px 9px; margin-bottom: 4px;">
    <div class="step-num" style="width: 20px; height: 20px; font-size: 8pt;">2</div>
    <div class="step-body"><strong>Asientos Tipo y captura rápida:</strong> dentro del editor presiona <kbd>Alt</kbd>+<kbd>1</kbd> (Gasto), <kbd>Alt</kbd>+<kbd>2</kbd> (Venta) o <kbd>Alt</kbd>+<kbd>3</kbd> (Provisión). Navega con <kbd>Tab</kbd>, busca cuentas con <kbd>F2</kbd>, copia el concepto superior con <kbd>"</kbd>/<kbd>F3</kbd>, desglosa <strong>IVA 16%</strong> con <kbd>F4</kbd> y auto-cuadra con <kbd>=</kbd> o <kbd>Espacio</kbd>.</div>
  </li>
  <li style="padding: 5.5px 9px; margin-bottom: 0;">
    <div class="step-num" style="width: 20px; height: 20px; font-size: 8pt;">3</div>
    <div class="step-body"><strong>Vincula CFDI / Pedimento y guarda (<kbd>Ctrl</kbd>+<kbd>Enter</kbd> o <kbd>Ctrl</kbd>+<kbd>S</kbd>):</strong> asocia UUIDs o captura un <strong>Pedimento Aduanal (<code>A1</code> / <code>IN</code> con IVA y DTA)</strong>; con diferencia <code>$0.00</code>, presiona <kbd>Ctrl</kbd>+<kbd>Enter</kbd> o <kbd>Ctrl</kbd>+<kbd>S</kbd> para guardar.</div>
  </li>
</ol>

<h2 style="margin: 8px 0 3px 0;">5.3 Herramientas Avanzadas en el Listado de Pólizas</h2>
<table style="font-size: 7.9pt; margin: 3px 0 0 0;">
  <thead>
    <tr>
      <th style="width: 29%; padding: 4px 7px;">Herramienta</th>
      <th style="padding: 4px 7px;">Descripción y Beneficio</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>Pre-pólizas e Importación Masiva</strong></td>
      <td style="padding: 3.5px 7px;">Crea asientos recurrentes con <strong>Pre-pólizas / Plantillas</strong> en 1 clic o realiza carga masiva validada desde <strong><code>CSV / XLSX / TXT / PL.xml</code></strong>.</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>Duplicar (<kbd>Ctrl</kbd>+<kbd>D</kbd>), Revertir y PDF</strong></td>
      <td style="padding: 3.5px 7px;">Clona pólizas recurrentes con nuevo folio, genera <strong>reversión automática</strong> en el periodo abierto o descarga <strong>Impresión / PDF Formal</strong> y CSV.</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>Filtros, Compacto y Libro Mayor</strong></td>
      <td style="padding: 3.5px 7px;">Filtra por tipo, origen o texto; activa <em>Modo Compacto</em> y haz clic en cualquier cuenta para abrir su auxiliar histórico al instante.</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>Cierre Anual (P13) y Asamblea (P01)</strong></td>
      <td style="padding: 3.5px 7px;"><strong>Cierre Anual (Mes 13)</strong> salda ingresos, costos y gastos contra <strong><code>Resultado del Ejercicio (305-01-001 / 305-02-001)</code></strong>. En Enero usa <strong>Traspaso Asamblea (P01)</strong> para moverlo a <strong><code>Resultados de Ejercicios Anteriores (301-02-001)</code></strong> sin doble conteo.</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>Flujo de Aprobación y Segmentos</strong></td>
      <td style="padding: 3.5px 7px;">Gestiona el estatus <strong><em>Borrador</em></strong>, <strong><em>Revisada</em></strong> o <strong><em>Aprobada</em></strong> (las pólizas <em>Aprobada</em> quedan bloqueadas contra edición o borrado para el rol <strong>Auxiliar</strong>) y clasifica por <strong>Segmento de Negocio</strong>.</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>Vista Multi-Periodo Cronológica</strong></td>
      <td style="padding: 3.5px 7px;">Al consultar todo el ejercicio, ordena cronológicamente por periodo y fecha descendente con separadores mensuales (ej. <code>P01 · EGRESO #9</code>).</td>
    </tr>
  </tbody>
</table>

<!-- ==================== CAPÍTULO 6 ==================== -->
<div class="page-break"></div>
<div class="chapter-header">
  <div class="chapter-kicker">Capítulo 6</div>
  <h1 class="chapter-title">Catálogo de Cuentas Anexo 24 y Libro Mayor (<kbd>Alt</kbd>+<kbd>4</kbd>)</h1>
</div>

<p>
  El <strong>Catálogo de Cuentas</strong> organiza la estructura contable de tu empresa conforme a la taxonomía del <strong>Anexo 24 del SAT</strong> (ya sea en modalidad General o Simplificada RESICO), manteniendo visibles los saldos acumulados y movimientos del periodo activo.
</p>

<div class="card-grid-2">
  <div class="info-card">
    <div class="info-card-title">Alta y Subcuentas (<kbd>Insert</kbd> / <kbd>Ctrl</kbd>+<kbd>D</kbd>)</div>
    <p>Selecciona una cuenta acumuladora y presiona <kbd>Insert</kbd> o <kbd>Ctrl</kbd>+<kbd>D</kbd> (subcuenta inmediata) —o <kbd>Alt</kbd>+<kbd>N</kbd> para cuenta nueva—. El sistema sugiere el siguiente código consecutivo respetando tu jerarquía (ej. <code>105-01-002</code>) y heredando tipo y naturaleza.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Navegación en Árbol y Filtros</div>
    <p>Busca con <kbd>F3</kbd>, muévete con <kbd>↑</kbd>/<kbd>↓</kbd>, pliega o despliega con <kbd>←</kbd>/<kbd>→</kbd>, usa <kbd>+</kbd>/<kbd>-</kbd> para expandir o contraer todo el árbol, edita con <kbd>Enter</kbd> o <kbd>F2</kbd> y abre el auxiliar con <kbd>Espacio</kbd>. Filtra por rubro o movimientos.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Importar CSV / CONTPAQi® (TXT) / XML Anexo 24</div>
    <p>Migra tu catálogo desde archivos <code>.csv</code>, <code>.txt</code> de CONTPAQi® o <strong>XML Anexo 24 (<code>CT.xml</code>)</strong> con validación previa, y exporta el catálogo vigente a Excel/CSV como respaldo o plantilla.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Reclasificación Masiva y Libro Mayor</div>
    <p>Usa el botón <strong>Reclasificar</strong> (disponible para <strong>Contador</strong> y <strong>Socio</strong>) para traspasar partidas en lote entre cuentas afectables. Haz clic en cualquier cuenta o saldo para abrir al instante su <strong>Libro Mayor</strong> con referencia a cada póliza.</p>
  </div>
</div>

<h2>6.1 Estructura Base por Rubros y Códigos Agrupadores SAT</h2>
<table>
  <thead>
    <tr>
      <th style="width: 16%;">Rango</th>
      <th style="width: 28%;">Rubro Contable</th>
      <th>Uso principal en la automatización fiscal y contable</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><code>100 – 199</code></td>
      <td><strong>Activo</strong></td>
      <td>Bancos (<code>102</code>), Clientes (<code>105</code>), Inventarios (<code>115</code>), IVA acreditable/pendiente y Activos Fijos con depreciación acumulada.</td>
    </tr>
    <tr>
      <td><code>200 – 299</code></td>
      <td><strong>Pasivo</strong></td>
      <td>Proveedores (<code>201</code>), Acreedores, Impuestos por pagar (ISR/IVA/ISN/IMSS) e IVA trasladado cobrado vs. pendiente.</td>
    </tr>
    <tr>
      <td><code>300 – 399</code></td>
      <td><strong>Capital Contable</strong></td>
      <td>Capital social, <em>Resultados acumulados de ejercicios anteriores</em> (<code>301-02-001</code>, agrupador <code>304.01</code>) y <em>Resultado / Pérdida del Ejercicio</em> (<code>305-01-001</code> / <code>305-02-001</code>, agrupador <code>305</code>) para cierre en Periodo 13.</td>
    </tr>
    <tr>
      <td><code>400 – 699</code></td>
      <td><strong>Ingresos, Costos y Gastos</strong></td>
      <td>Ventas/Servicios, Costo de Ventas (<code>501</code>), Gastos Generales (<code>601</code>), Sueldos/IMSS y cuentas vinculadas a reglas por RFC.</td>
    </tr>
    <tr>
      <td><code>801</code></td>
      <td><strong>No Deducibles</strong></td>
      <td>Cuenta receptora automática de la proporción no deducible en gastos parciales (Art. 28 LISR) y conciliación fiscal anual.</td>
    </tr>
  </tbody>
</table>

<div class="callout callout-blue">
  <div class="callout-title">Protección de Cuentas con Movimientos, Inventarios (115) y Confirmación Segura</div>
  Las cuentas con movimientos quedan protegidas contra eliminación accidental, los catálogos incluyen cuentas base de <strong>Almacén / Inventarios (<code>115-00-000</code> y <code>115-01-001</code>)</strong> para Costo de Ventas, y toda eliminación de cuenta en el árbol solicita confirmación en línea antes de ejecutarse.
</div>

<!-- ==================== CAPÍTULO 7 ==================== -->
<div class="page-break"></div>
<div class="chapter-header">
  <div class="chapter-kicker">Capítulo 7</div>
  <h1 class="chapter-title">Bancos, CxC/CxP, Nómina, Inventario y Día 17 (<kbd>Alt</kbd>+<kbd>5</kbd>)</h1>
</div>

<p>
  Este módulo organiza en <strong>8 pestañas</strong> la operación de tesorería, cartera PPD, nómina, inventarios y determinación de impuestos provisionales para Régimen General, Persona Física y RESICO:
</p>

<h2>7.1 Las 8 Pestañas Operativas y Tesorería</h2>
<table style="font-size: 7.9pt;">
  <thead>
    <tr>
      <th style="width: 25%; padding: 4px 7px;">Pestaña / Área</th>
      <th style="padding: 4px 7px;">Capacidades prácticas paso a paso</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>1. Conciliación Bancos</strong></td>
      <td style="padding: 3.5px 7px;">
        <strong>Mapeador CSV Flexible</strong> o <strong>PDF Bancario con IA</strong> (hasta <code>7.5 MB</code>). Concilia <strong>1:1</strong>, <strong>Varios a 1</strong> y <strong>N:M</strong>, y <strong>genera pólizas directamente desde líneas del estado de cuenta</strong>.
      </td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>2. DIOT (.txt) y 3. Padrón 69-B</strong></td>
      <td style="padding: 3.5px 7px;">
        Exporta el <strong>layout oficial SAT 2025/2026 de 54 campos</strong> (16%, 8% frontera Norte/Sur, 0%, exento, importaciones, IVA íntegro vs. proporcional e IVA no acreditable por causa). En <strong>Padrón 69-B</strong> gestiona terceros (<code>04</code>, <code>05</code>, <code>15</code>) y cruce EFOS.
      </td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>4. Activos Fijos (INPC)</strong></td>
      <td style="padding: 3.5px 7px;">
        Depreciación contable y deducción fiscal actualizada (topes Art. 36 LISR y reglas RESICO PM), <strong>Baja / Enajenación de activos</strong>, <strong>Catálogo INPC</strong> personalizable y póliza mensual automática.
      </td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>5. Cédula Día 17</strong></td>
      <td style="padding: 3.5px 7px;">
        ISR provisional e IVA definitivo (General, PF y RESICO), prorrateo Art. 5 LIVA, fluctuación USD, sincronización con <strong>Declaración Anual</strong>, pólizas de provisión y <strong>Guía DyP Casilla por Casilla (Art. 20 CFF)</strong> con copiado en 1 clic.
      </td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>6. CxC / CxP (PPD)</strong></td>
      <td style="padding: 3.5px 7px;">
        Facturas <code>PPD</code> descontando <strong>Pagos 2.0</strong> (con USD exacto), antigüedad interactiva (<code>0–30</code>, <code>31–60</code>, <code>61–90</code>, <code>+90</code>), copia de UUID y <strong>Estados de Cuenta por cliente o proveedor</strong> (vista y exportación).
      </td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>7. Nómina / IMSS / ISN</strong></td>
      <td style="padding: 3.5px 7px;">
        Amarra CFDIs de <strong>Nómina 1.2</strong> contra libros y Día 17, edita la <strong>Base Gravable ISN ($)</strong> (con <em>Usar nómina</em> y los 32 estados), revisa la vista previa y emite la póliza de provisión SUA + ISN.
      </td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>8. Inventario / Costo</strong></td>
      <td style="padding: 3.5px 7px;">
        Controla inventario inicial y final en Almacén (<code>115</code>) bajo método <em>Analítico</em> o <em>Perpetuo</em> tomando compras de la balanza, con alertas si el final excede lo disponible y confirmación si ya hay póliza vinculada.
      </td>
    </tr>
  </tbody>
</table>

<h2>7.2 Detalle de Cédula Día 17: Flujo RESICO, Topes e IVA Multi-Tasa</h2>
<div class="card-grid-2">
  <div class="info-card">
    <div class="info-card-title">Base Devengada vs. Flujo de Efectivo RESICO</div>
    <p>Para contribuyentes RESICO (PF 626 / PM 626), compara la <strong>Base Contable Devengada</strong> frente al <strong>Flujo de Efectivo</strong> (ingresos cobrados <code>PUE + Pago 2.0</code> sin duplicar notas de crédito sobre facturas <code>PPD</code>), acreditando la <strong>retención de ISR 1.25%</strong> (Art. 113-J LISR). El <em>Coeficiente de Utilidad</em> se marca como <em>No aplica en RESICO</em>.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Semáforo de Topes RESICO ($3.5M / $35M)</div>
    <p>Supervisa ingresos acumulados del ejercicio con un semáforo preventivo (<code>OK</code>, <code>Precaución ≥ 80%</code>, <code>Crítica ≥ 95%</code> y <code>Excedido</code>) sobre el tope anual de <strong><code>$3.5 MDP</code> (PF)</strong> y <strong><code>$35 MDP</code> (PM)</strong>; en régimen 612 muestra el desglose de flujo sin alertas RESICO.</p>
  </div>
</div>

<div class="callout callout-emerald">
  <div class="callout-title">IVA Multi-Tasa, Prorrateo Art. 5 LIVA, Fluctuación USD y Provisiones</div>
  La Cédula Día 17 desglosa bases al <strong>16%</strong>, <strong>8% frontera</strong>, <strong>0%</strong>, <strong>Exento</strong> e <strong>IEPS acreditable</strong> (incluyendo traslados exentos en CFDIs mixtos), calcula el <strong>Factor de Prorrateo (Art. 5 LIVA)</strong>, evalúa fluctuación cambiaria USD en Complementos de Pago parciales o que liquidan varias facturas con corte mensual y provisiona pólizas con límite recorrido a día hábil.
</div>

<!-- ==================== CAPÍTULO 8 ==================== -->
<div class="page-break"></div>
<div class="chapter-header">
  <div class="chapter-kicker">Capítulo 8</div>
  <h1 class="chapter-title">Estados NIF, Auxiliares, Anexo 24, Anual y 605 (<kbd>Alt</kbd>+<kbd>6</kbd>)</h1>
</div>

<p style="font-size: 9pt; margin-bottom: 6px;">
  <strong>Estados Financieros</strong> reúne 8 pestañas para emitir los 4 estados financieros NIF, auxiliares y diario general, los 5 XML oficiales de Contabilidad Electrónica Anexo 24 v1.3, la Declaración Anual y el Dossier ejecutivo de entrega.
</p>

<h2 style="margin: 8px 0 4px 0;">8.1 Reportes Financieros NIF, Vista 12 Columnas y Auxiliares / Diario General</h2>
<div class="card-grid-2" style="margin: 4px 0 7px 0;">
  <div class="info-card" style="padding: 7px 9.5px;">
    <div class="info-card-title">Balanza y Balance General (NIF B-6)</div>
    <p><em>Balanza de Comprobación</em> con sumas iguales, filtro por nivel y clic al Libro Mayor. <em>Balance General</em> clasificado (incluyendo depreciaciones con signo natural) validando <code>Activo = Pasivo + Capital</code>.</p>
  </div>
  <div class="info-card" style="padding: 7px 9.5px;">
    <div class="info-card-title">Estado de Resultados (NIF B-3 · 7 y 12 Col.)</div>
    <p>Vista estándar de <strong>7 columnas</strong> con análisis vertical (%) sobre ventas y vista <strong>Comparativo Mensual de 12 Columnas</strong> (Enero–Diciembre) exportable a Excel/CSV.</p>
  </div>
  <div class="info-card" style="padding: 7px 9.5px;">
    <div class="info-card-title">Auxiliares y Diario General</div>
    <p>Nueva pestaña para consultar, imprimir o exportar movimientos por <strong>rango de cuentas</strong> y el <strong>Libro Diario General</strong> del periodo, con filtro por cuenta e historial completo de pólizas.</p>
  </div>
  <div class="info-card" style="padding: 7px 9.5px;">
    <div class="info-card-title">Flujos (B-2), Capital (B-4) y Segmentos</div>
    <p><em>Estado de Flujos de Efectivo (NIF B-2)</em>, <em>Cambios en el Capital Contable (NIF B-4)</em> y <em>Comparativo Interanual</em>. Filtra reportes por <strong>Segmento de Negocio</strong> (sucursal o proyecto).</p>
  </div>
</div>

<h2 style="margin: 9px 0 4px 0;">8.2 Contabilidad Electrónica SAT: Los 5 XML Anexo 24 v1.3 y Validador XSD</h2>
<table style="font-size: 8pt; margin: 4px 0 7px 0;">
  <thead>
    <tr>
      <th style="width: 22%; padding: 4px 7px;">Archivo Oficial</th>
      <th style="width: 12%; padding: 4px 7px;">Clave</th>
      <th style="padding: 4px 7px;">Contenido y Uso ante el SAT (Regla 2.8.1.5 RMF)</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>Catálogo de Cuentas</strong></td>
      <td style="padding: 3.5px 7px;"><code>CT.xml</code></td>
      <td style="padding: 3.5px 7px;">Cuentas contables mapeadas a Código Agrupador SAT, nivel y naturaleza (envío inicial o al modificar).</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>Balanza de Comprobación</strong></td>
      <td style="padding: 3.5px 7px;"><code>BN / BC</code></td>
      <td style="padding: 3.5px 7px;">Normal o Complementaria mensual y de cierre (<strong>Mes 13</strong>). Disponible en paquete <strong><code>ZIP Mensual (CT + BN)</code></strong>.</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>Pólizas del Periodo</strong></td>
      <td style="padding: 3.5px 7px;"><code>PL.xml</code></td>
      <td style="padding: 3.5px 7px;">Detalle de pólizas con <code>CompNal</code>, <code>CompExt</code> y métodos de pago para devoluciones o auditorías.</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>Auxiliar de Folios</strong></td>
      <td style="padding: 3.5px 7px;"><code>XF.xml</code></td>
      <td style="padding: 3.5px 7px;">Relación de UUID fiscales vinculados por póliza para actos de fiscalización, devolución o compensación.</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>Auxiliar de Cuentas</strong></td>
      <td style="padding: 3.5px 7px;"><code>XC.xml</code></td>
      <td style="padding: 3.5px 7px;">Movimientos y saldos por cuenta y subcuenta ante requerimientos de la autoridad.</td>
    </tr>
  </tbody>
</table>
<div class="callout callout-emerald" style="padding: 6.5px 10px; font-size: 8.1pt; margin: 5px 0 8px 0;">
  <div class="callout-title">Pre-validador XSD SAT 1.3 en Pantalla y Descarga .ZIP Oficial</div>
  Antes de descargar, LibrePaq ejecuta el <strong>pre-validador estructural XSD v1.3 en vivo</strong> marcando errores o advertencias fiscales (como agrupadores faltantes o folios de requerimiento de ejemplo en <code>PL</code>/<code>XF</code>/<code>XC</code>). Descarga cada archivo en <code>.zip</code> individual o baja juntos Catálogo y Balanza con <strong>ZIP Mensual (CT + BN)</strong>.
</div>

<h2 style="margin: 8px 0 4px 0;">8.3 Dossier de Cierre y Entregables Ejecutivos (Membrete y Firmas)</h2>
<div class="card-grid-3" style="margin: 4px 0 0 0;">
  <div class="info-card" style="padding: 7px 9px;">
    <div class="info-card-title" style="font-size: 8.5pt;">Libro Excel (.xlsx)</div>
    <p style="font-size: 7.9pt;">Multi-hoja con Portada y Razones Financieras, Balanza, Estado de Resultados, Balance General, Antigüedad NIF y Cédula Día 17.</p>
  </div>
  <div class="info-card" style="padding: 7px 9px;">
    <div class="info-card-title" style="font-size: 8.5pt;">Carpeta de Cierre (.zip)</div>
    <p style="font-size: 7.9pt;">Empaqueta en 1 clic los CSVs contables y fiscales del periodo junto con los XML oficiales de Anexo 24 (<code>CT</code> y <code>BN</code>).</p>
  </div>
  <div class="info-card" style="padding: 7px 9px;">
    <div class="info-card-title" style="font-size: 8.5pt;">Centro de Impresión / PDF</div>
    <p style="font-size: 7.9pt;">Personaliza logotipo del despacho, notas del contador y firmas con Cédula Profesional (avisa si siguen activas firmas de ejemplo).</p>
  </div>
</div>

<!-- ==================== CAPÍTULO 8 (CONT.) ==================== -->
<div class="page-break"></div>
<div class="chapter-header">
  <div class="chapter-kicker">Capítulo 8 (Continuación)</div>
  <h1 class="chapter-title">Declaración Anual, Cierre P13 y Régimen 605</h1>
</div>

<h2 style="margin: 6px 0 4px 0;">8.4 Pestaña Declaración Anual (PM General, Personas Físicas y RESICO)</h2>
<p style="font-size: 8.9pt; margin-bottom: 5px;">
  Excluye automáticamente la Póliza de Cierre Anual (Periodo 13) para preservar íntegros los ingresos y costos del ejercicio. Permite capturar índices INPC, PTU pagada, no deducibles manuales, capital y dividendos —con alerta de <em>cambios sin guardar</em> y exportación <strong>Anual (.CSV) / Excel</strong>— para determinar:
</p>
<ul style="font-size: 8.6pt; line-height: 1.44; margin: 3px 0 9px 0;">
  <li><strong>Ajuste Anual por Inflación (solo PM Régimen General):</strong> promedio anual de créditos vs. deudas aplicando el factor INPC, clasificado como <em>Ingreso Acumulable</em>, <em>Deducción Autorizada</em> o <em>Sin Efecto</em> (exento en RESICO / PF).</li>
  <li><strong>Conciliación Contable-Fiscal, Pérdidas y PTU 10%:</strong> integra no deducibles (<code>801</code>), deducción fiscal de activos y <strong>amortización de pérdidas fiscales actualizadas con INPC</strong>.</li>
  <li><strong>Determinación ISR Sincronizada con Día 17:</strong> calcula <code>ISR Causado − Pagos Provisionales Efectuados − ISR Retenido Acreditable</code> reflejando los enteros registrados en la Cédula Día 17.</li>
  <li><strong>Nuevo Coeficiente de Utilidad, CUCA y CUFIN:</strong> determina el C.U. del siguiente ejercicio y actualiza los saldos de <strong>CUCA</strong> (Art. 78 LISR) y <strong>CUFIN</strong> (Art. 77 LISR).</li>
</ul>

<h2 style="margin: 9px 0 4px 0;">8.5 Ruta Guiada de Cierre Anual (Periodo 13 y Traspaso de Asamblea)</h2>
<ol class="step-list" style="margin: 4px 0 10px 0;">
  <li style="padding: 6px 10px; margin-bottom: 4.5px; font-size: 8.6pt;">
    <div class="step-num" style="width: 21px; height: 21px; font-size: 8pt;">1</div>
    <div class="step-body"><strong>Concilia Diciembre (P12) y valida vigencia SAT &lt;24 h:</strong> verifica 0 CFDIs pendientes, conciliación bancaria en todas las cuentas <code>102*</code>, Amarre 3-Vías en verde y revalidación SAT vigente en los últimos 24 h.</div>
  </li>
  <li style="padding: 6px 10px; margin-bottom: 4.5px; font-size: 8.6pt;">
    <div class="step-num" style="width: 21px; height: 21px; font-size: 8pt;">2</div>
    <div class="step-body"><strong>Genera Póliza de Cierre Anual en Periodo 13 y Balanza 13:</strong> desde <em>Pólizas → Herramientas</em>, ejecuta <strong>Cierre Anual (Mes 13)</strong> contra <code>305-01-001</code> (o <code>305-02-001</code> si es pérdida) y descarga tu Balanza de Cierre (<code>BN</code> Mes 13).</div>
  </li>
  <li style="padding: 6px 10px; margin-bottom: 4.5px; font-size: 8.6pt;">
    <div class="step-num" style="width: 21px; height: 21px; font-size: 8pt;">3</div>
    <div class="step-body"><strong>Determina y guarda la Declaración Anual:</strong> en <em>Estados Financieros → Declaración Anual</em>, confirma INPC, PTU, CUCA/CUFIN y pérdidas fiscales (el cálculo excluye automáticamente la póliza de cierre P13 para mantener saldos de resultados).</div>
  </li>
  <li style="padding: 6px 10px; margin-bottom: 0; font-size: 8.6pt;">
    <div class="step-num" style="width: 21px; height: 21px; font-size: 8pt;">4</div>
    <div class="step-body"><strong>Activa candado en P13 y aplica Traspaso Asamblea (P01):</strong> bloquea el Periodo 13 y en Enero del siguiente ejercicio ejecuta <strong>Traspaso Asamblea (P01)</strong> para mover el resultado de <code>305-01-001</code> a <code>301-02-001</code> sin doble conteo.</div>
  </li>
</ol>

<h2 style="margin: 9px 0 4px 0;">8.6 Modo Adaptativo para Personas Físicas — Sueldos y Salarios (Régimen 605)</h2>
<div class="callout callout-emerald" style="padding: 9px 12px; font-size: 8.5pt;">
  <div class="callout-title" style="font-size: 8.9pt;">Interfaz Simplificada Automática para Asalariados (Régimen 605)</div>
  <p style="margin-bottom: 5px;">
    Al registrar un RFC con <strong>Régimen 605</strong>, LibrePaq oculta pólizas y catálogos complejos para mostrar <strong>4 vistas enfocadas</strong> (puedes alternar a <em>ERP Completo</em> desde <em>Mi Perfil y e.firma</em> cuando lo requieras):
  </p>
  <table style="margin: 4px 0 6px 0; font-size: 7.9pt; background: #ffffff;">
    <thead>
      <tr>
        <th style="width: 12%; padding: 3.5px 6px;">Atajo</th>
        <th style="width: 28%; padding: 3.5px 6px;">Vista Real en el Menú</th>
        <th style="padding: 3.5px 6px;">Qué consultas o administras</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="padding: 3px 6px;"><kbd>Alt</kbd>+<kbd>1</kbd></td>
        <td style="padding: 3px 6px;"><strong>Mi Resumen Fiscal</strong></td>
        <td style="padding: 3px 6px;">Resumen de nómina, deducciones personales, alertas de obligatoriedad y saldo estimado.</td>
      </tr>
      <tr>
        <td style="padding: 3px 6px;"><kbd>Alt</kbd>+<kbd>2</kbd></td>
        <td style="padding: 3px 6px;"><strong>Mis Comprobantes SAT</strong></td>
        <td style="padding: 3px 6px;">Descarga SAT etiquetada como <strong><em>Recibidos (Nómina y Deducciones)</em></strong>, nóminas <code>CFDI N</code> por patrón y facturas <code>D01–D10</code>.</td>
      </tr>
      <tr>
        <td style="padding: 3px 6px;"><kbd>Alt</kbd>+<kbd>3</kbd></td>
        <td style="padding: 3px 6px;"><strong>Declaración Anual</strong></td>
        <td style="padding: 3px 6px;">Topes <strong>Art. 151 LISR / UMA</strong>, intereses hipotecarios (<code>D05</code>)/bancarios, cálculo <strong>Art. 152 LISR</strong> y papel de trabajo <code>.xlsx</code>.</td>
      </tr>
      <tr>
        <td style="padding: 3px 6px;"><kbd>Alt</kbd>+<kbd>4</kbd></td>
        <td style="padding: 3px 6px;"><strong>Mi Perfil y e.firma</strong></td>
        <td style="padding: 3px 6px;">Datos fiscales, carga/programación de e.firma y botón para cambiar entre Modo 605 y ERP Completo.</td>
      </tr>
    </tbody>
  </table>
  <p style="margin: 0; font-size: 8.1pt;">
    Alerta automáticamente si existe obligatoriedad de presentar Anual (<strong>2 o más patrones simultáneos</strong> o ingresos mayores a <code>$400,000</code>) y estima <strong>Saldo a Favor</strong> o <strong>ISR a Cargo</strong> antes de presentar en el portal del SAT.
  </p>
</div>

<!-- ==================== CAPÍTULO 9 ==================== -->
<div class="page-break"></div>
<div class="chapter-header">
  <div class="chapter-kicker">Capítulo 9</div>
  <h1 class="chapter-title">Monitor Despacho (<kbd>Alt</kbd>+<kbd>8</kbd>), Configuración (<kbd>Alt</kbd>+<kbd>7</kbd>) y Equipo</h1>
</div>

<h2 style="margin: 6px 0 4px 0;">9.1 Monitor Despacho (<kbd>Alt</kbd>+<kbd>8</kbd>): Tablero Semáforo Multi-Cliente</h2>
<div class="callout callout-blue" style="padding: 7px 11px; margin: 4px 0 8px 0; font-size: 8.3pt;">
  <div class="callout-title">Control Centralizado de Todos tus RFCs en Una Sola Pantalla</div>
  El módulo <strong>Monitor Despacho</strong> consolida en vivo el estado de cada empresa con semáforo operativo (<strong>Al día</strong>, <strong>Pendientes</strong> o <strong>Críticas</strong>): avance de cierre mensual, CFDIs del mes y por contabilizar, conteo de <strong>alertas EFOS 69-B</strong>, conciliación bancaria, impuestos <strong>Día 17</strong> (ISR, IVA y Retenciones) y <strong>vigencia de e.firma</strong> (<em>Vigente</em>, <em>Por vencer</em>, <em>Vencida</em> o <em>Sin FIEL</em>). Filtra por color y haz clic para saltar en 1 clic a la Bóveda ADD, Día 17 o e.firma de esa empresa.
</div>

<h2 style="margin: 8px 0 3px 0;">9.2 Las 7 Pestañas de Configuración y Empresa (<kbd>Alt</kbd>+<kbd>7</kbd>)</h2>
<table style="font-size: 8pt; margin: 3px 0 7px 0;">
  <thead>
    <tr>
      <th style="width: 25%; padding: 4px 7px;">Pestaña</th>
      <th style="padding: 4px 7px;">Qué configurar aquí</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>1. Directorio</strong></td>
      <td style="padding: 3.5px 7px;">Consulta todas las empresas del despacho, cambia la empresa activa y da de alta nuevos RFCs con el asistente de 5 pasos.</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>2. Empresa y Reglas</strong></td>
      <td style="padding: 3.5px 7px;">Edita datos CSF, activa/retira el <strong>Candado de Periodo</strong>, administra <strong>Reglas Contables por RFC / ClaveProdServ y No Deducibles (801)</strong> y da de alta <strong>Segmentos de Negocio</strong> (sucursales, proyectos o unidades).</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>3. e.Firma / SAT</strong></td>
      <td style="padding: 3.5px 7px;">Carga o renueva <code>.cer</code>, <code>.key</code> y contraseña cifrada, revisa vigencia e historial SAT y activa la <strong>Descarga Automática SAT</strong> (<em>Semanal + Cierre de mes</em>, <em>Quincenal</em> o <em>Diaria</em>) con avisos por correo.</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>4. Cédula Día 17</strong></td>
      <td style="padding: 3.5px 7px;">Configura Coeficiente de Utilidad, Tipo de Cambio DOF, pérdidas fiscales por amortizar, pagos provisionales y saldo a favor de IVA previo.</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>5. Respaldos</strong></td>
      <td style="padding: 3.5px 7px;">Descarga o restaura el <strong>respaldo integral JSON</strong> (XML, impuestos, reglas, inventarios, activos y parámetros anuales), importa catálogos CSV y abre el <strong>Asistente de Migración CONTPAQi® (3 pasos)</strong>.</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>6. Atajos F1</strong></td>
      <td style="padding: 3.5px 7px;">Consulta interactiva de todos los atajos de teclado de la plataforma.</td>
    </tr>
    <tr>
      <td style="padding: 3.5px 7px;"><strong>7. Equipo y Bitácora</strong></td>
      <td style="padding: 3.5px 7px;">Autoriza colaboradores o clientes por rol, delimita acceso por RFC y consulta la <strong>Bitácora de Auditoría</strong> en español contable.</td>
    </tr>
  </tbody>
</table>

<h2 style="margin: 8px 0 4px 0;">9.3 Equipo del Despacho, Permisos por Empresa y Bitácora</h2>
<div class="card-grid-2" style="margin: 4px 0 0 0;">
  <div class="info-card" style="padding: 7.5px 10px;">
    <div class="info-card-title">Permisos por Rol e Invitación Directa</div>
    <p>Autoriza por correo uno de 4 roles: <strong>Socio</strong>, <strong>Contador</strong>, <strong>Auxiliar</strong> (pólizas <em>Aprobada</em> protegidas) o <strong>Cliente (Solo lectura)</strong>. Usa <strong>Copiar enlace e instrucciones</strong> para compartir el acceso; se activa al iniciar sesión en <code>librepaq.com</code> con ese mismo correo.</p>
  </div>
  <div class="info-card" style="padding: 7.5px 10px;">
    <div class="info-card-title">Acceso por Empresa y Bitácora en Español</div>
    <p>Delimita qué empresas (<code>RFC · Razón Social</code>) puede ver cada integrante. En la <strong>Bitácora de Auditoría</strong> consulta quién creó pólizas, reclasificó cuentas, contabilizó CFDIs o cerró periodos, con filtro instantáneo y hora oficial CDMX.</p>
  </div>
</div>

<!-- ==================== CAPÍTULO 10 ==================== -->
<div class="page-break"></div>
<div class="chapter-header">
  <div class="chapter-kicker">Capítulo 10</div>
  <h1 class="chapter-title">Referencia Rápida de Atajos y Lista de Verificación Operativa</h1>
</div>

<h2 style="margin: 6px 0 3px 0;">10.1 Tabla Maestra de Atajos de Teclado</h2>
<table style="margin: 3px 0 5px 0; font-size: 7.7pt;">
  <thead>
    <tr>
      <th style="width: 13%; padding: 3.5px 6px;">Contexto</th>
      <th style="width: 31%; padding: 3.5px 6px;">Atajo</th>
      <th style="padding: 3.5px 6px;">Acción</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td style="padding: 2.8px 6px;"><span class="badge badge-slate">Global</span></td>
      <td style="padding: 2.8px 6px;"><kbd>Ctrl</kbd>+<kbd>K</kbd></td>
      <td style="padding: 2.8px 6px;">Abrir Buscador Rápido Universal.</td>
    </tr>
    <tr>
      <td style="padding: 2.8px 6px;"><span class="badge badge-slate">Global</span></td>
      <td style="padding: 2.8px 6px;"><kbd>Ctrl</kbd>+<kbd>E</kbd></td>
      <td style="padding: 2.8px 6px;">Cambiar de empresa fiscal (Selector de Empresas Multi-RFC).</td>
    </tr>
    <tr>
      <td style="padding: 2.8px 6px;"><span class="badge badge-slate">Global</span></td>
      <td style="padding: 2.8px 6px;"><kbd>Alt</kbd>+<kbd>1</kbd> .. <kbd>Alt</kbd>+<kbd>8</kbd></td>
      <td style="padding: 2.8px 6px;">Saltar directamente a cada uno de los 8 módulos principales (incluido Monitor Despacho).</td>
    </tr>
    <tr>
      <td style="padding: 2.8px 6px;"><span class="badge badge-slate">Global</span></td>
      <td style="padding: 2.8px 6px;"><kbd>Alt</kbd>+<kbd>[</kbd> / <kbd>Alt</kbd>+<kbd>]</kbd></td>
      <td style="padding: 2.8px 6px;">Retroceder o avanzar periodo contable (hasta Periodo 13 de Cierre Anual).</td>
    </tr>
    <tr>
      <td style="padding: 2.8px 6px;"><span class="badge badge-slate">Global</span></td>
      <td style="padding: 2.8px 6px;"><kbd>Ctrl</kbd>+<kbd>B</kbd> / <kbd>F1</kbd> / <kbd>?</kbd> / <kbd>Esc</kbd></td>
      <td style="padding: 2.8px 6px;">Colapsar barra lateral / Abrir guía de atajos (<kbd>?</kbd> fuera de inputs) / Cerrar ventana activa.</td>
    </tr>
    <tr>
      <td style="padding: 2.8px 6px;"><span class="badge badge-blue">ADD CFDI</span></td>
      <td style="padding: 2.8px 6px;"><kbd>Alt</kbd>+<kbd>U</kbd> / <kbd>Alt</kbd>+<kbd>S</kbd> / <kbd>/</kbd></td>
      <td style="padding: 2.8px 6px;">Cargar XML/ZIP / Extranjero o Sin CFDI / Buscar (<kbd>Espacio</kbd> selecciona fila, <kbd>Enter</kbd> abre visor).</td>
    </tr>
    <tr>
      <td style="padding: 2.8px 6px;"><span class="badge badge-emerald">Pólizas</span></td>
      <td style="padding: 2.8px 6px;"><kbd>Alt</kbd>+<kbd>N</kbd> / <kbd>Insert</kbd> / <kbd>Ctrl</kbd>+<kbd>D</kbd></td>
      <td style="padding: 2.8px 6px;">Nueva póliza o agregar renglón en editor / Duplicar póliza seleccionada.</td>
    </tr>
    <tr>
      <td style="padding: 2.8px 6px;"><span class="badge badge-emerald">Pólizas</span></td>
      <td style="padding: 2.8px 6px;"><kbd>F2</kbd> / <kbd>F4</kbd> / <kbd>=</kbd> / <kbd>"</kbd></td>
      <td style="padding: 2.8px 6px;">Buscar cuenta / Desglosar IVA 16% / Auto-cuadrar / Copiar renglón superior.</td>
    </tr>
    <tr>
      <td style="padding: 2.8px 6px;"><span class="badge badge-emerald">Pólizas</span></td>
      <td style="padding: 2.8px 6px;"><kbd>Alt</kbd>+<kbd>1..3</kbd> / <kbd>Ctrl</kbd>+<kbd>Enter</kbd> / <kbd>Ctrl</kbd>+<kbd>S</kbd></td>
      <td style="padding: 2.8px 6px;">Asiento Tipo en nueva póliza (Gasto, Venta, Provisión) / Guardar póliza cuadrada.</td>
    </tr>
    <tr>
      <td style="padding: 2.8px 6px;"><span class="badge badge-amber">Catálogo</span></td>
      <td style="padding: 2.8px 6px;"><kbd>F3</kbd> / <kbd>Insert</kbd> / <kbd>Ctrl</kbd>+<kbd>D</kbd> / <kbd>+</kbd> <kbd>-</kbd></td>
      <td style="padding: 2.8px 6px;">Buscar / + Cuenta / Subcuenta inmediata / Expandir o contraer árbol (<kbd>F2</kbd> editar, <kbd>Espacio</kbd> Mayor).</td>
    </tr>
  </tbody>
</table>

<h2 style="margin: 7px 0 3px 0;">10.2 Lista de Verificación de Arranque (Tus Primeros 15 Minutos)</h2>
<ul class="checklist" style="margin: 2px 0 5px 0;">
  <li style="padding: 3px 8px; font-size: 8pt;"><span class="chk-box"></span><span><strong>Crea tu cuenta</strong> en <code>librepaq.com</code> (con Google o correo/contraseña) y verifica tu acceso.</span></li>
  <li style="padding: 3px 8px; font-size: 8pt;"><span class="chk-box"></span><span><strong>Registra tu primera empresa</strong> con el Asistente de 5 Pasos (CSF PDF o XML CFDI 4.0) o usa la <em>Migración CONTPAQi® (3 pasos)</em>.</span></li>
  <li style="padding: 3px 8px; font-size: 8pt;"><span class="chk-box"></span><span><strong>Sube tu e.firma y activa Descarga Automática SAT</strong> en <em>3. e.Firma / SAT</em> (con aviso por correo); invita a tu equipo o clientes en <em>7. Equipo y Bitácora</em>.</span></li>
  <li style="padding: 3px 8px; font-size: 8pt;"><span class="chk-box"></span><span><strong>Descarga Emitidos + Recibidos del SAT</strong>, ejecuta <em>Validar SAT en Lote</em>, revisa reglas/segmentos en <em>2. Empresa y Reglas</em> y contabiliza.</span></li>
</ul>

<h2 style="margin: 7px 0 3px 0;">10.3 Lista de Verificación de Cierre Contable y Fiscal Mensual</h2>
<ul class="checklist" style="margin: 2px 0 5px 0;">
  <li style="padding: 3px 8px; font-size: 8pt;"><span class="chk-box"></span><span><strong>Bóveda ADD, Metadata y 69-B:</strong> evidencia SAT reciente (&lt;24 h), cero canceladas con póliza viva, sin alertas 69-B y 0 CFDIs pendientes.</span></li>
  <li style="padding: 3px 8px; font-size: 8pt;"><span class="chk-box"></span><span><strong>Bancos (102*), CxC/CxP y Nómina:</strong> conciliación CSV/PDF IA (1:1, Varios a 1 o N:M) en todas las cuentas, cartera PPD y Nómina 1.2 + SUA/ISN.</span></li>
  <li style="padding: 3px 8px; font-size: 8pt;"><span class="chk-box"></span><span><strong>Amarre 3-Vías y Guía DyP Día 17:</strong> valida el cruce <em>ADD ↔ Libros ↔ DIOT</em>, calcula ISR/IVA/prorrateo y copia casillas con la <em>Guía DyP</em>.</span></li>
  <li style="padding: 3px 8px; font-size: 8pt;"><span class="chk-box"></span><span><strong>DIOT 54 Campos, NIF y Anexo 24:</strong> archivo <code>.txt</code> DIOT 2025/2026, 4 Estados NIF + Auxiliares y <code>ZIP Mensual (CT + BN)</code> pre-validado XSD.</span></li>
  <li style="padding: 3px 8px; font-size: 8pt;"><span class="chk-box"></span><span><strong>Dossier, Candado y Monitor (<kbd>Alt</kbd>+<kbd>8</kbd>):</strong> exporta Excel/ZIP con firmas reales, guarda respaldo JSON, activa <strong>Candado de Periodo</strong> y supervisa en <em>Monitor Despacho</em>.</span></li>
</ul>

<div class="callout callout-emerald" style="margin: 6px 0 0 0; padding: 6.5px 10px; font-size: 8.1pt;">
  <div class="callout-title" style="font-size: 8.3pt;">Soporte Técnico y Ayuda en Línea</div>
  ¿Tienes dudas durante tu configuración inicial? Dentro de la aplicación cuentas con el botón de <strong>Soporte por WhatsApp</strong> en la esquina inferior derecha y la guía interactiva de atajos pulsando <kbd>F1</kbd> o <kbd>?</kbd> en cualquier momento. También puedes visitar <strong>https://librepaq.com</strong>.
</div>

</body>
</html>`;
}

async function main() {
  const executablePath = findBrowserExecutable();
  const logoDataUri = loadLogoDataUri();
  const html = buildManualHtml(logoDataUri);

  fs.mkdirSync(path.dirname(OUTPUT_PDF), { recursive: true });

  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });

    await page.pdf({
      path: OUTPUT_PDF,
      preferCSSPageSize: true,
      printBackground: true
    });

    fs.mkdirSync(path.dirname(PUBLIC_PDF), { recursive: true });
    fs.copyFileSync(OUTPUT_PDF, PUBLIC_PDF);

    const stats = fs.statSync(OUTPUT_PDF);
    console.log(`PDF generado exitosamente: ${OUTPUT_PDF} (${(stats.size / 1024).toFixed(1)} KB)`);
    console.log(`Copia pública sincronizada: ${PUBLIC_PDF}`);
  } finally {
    await browser.close();
  }
}

await main();
