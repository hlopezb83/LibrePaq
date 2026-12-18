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
    margin: 0.6in 0.52in 0.6in 0.52in;
    @top-left {
      content: 'LibrePaq Pro — Manual de Usuario';
      font-family: 'Segoe UI', Arial, sans-serif;
      font-size: 7.5pt;
      font-weight: 700;
      color: #0f172a;
      border-bottom: 0.5pt solid #cbd5e1;
      padding-bottom: 4pt;
      margin-bottom: 8pt;
      vertical-align: bottom;
    }
    @top-right {
      content: 'Contabilidad Electrónica SAT • CFDI 4.0 & Anexo 24';
      font-family: 'Segoe UI', Arial, sans-serif;
      font-size: 7.5pt;
      color: #475569;
      border-bottom: 0.5pt solid #cbd5e1;
      padding-bottom: 4pt;
      margin-bottom: 8pt;
      vertical-align: bottom;
    }
    @bottom-left {
      content: 'librepaq.com • Horario Oficial del Centro de México (CDMX)';
      font-family: 'Segoe UI', Arial, sans-serif;
      font-size: 7.5pt;
      color: #475569;
      border-top: 0.5pt solid #cbd5e1;
      padding-top: 4pt;
      margin-top: 8pt;
      vertical-align: top;
    }
    @bottom-right {
      content: 'Página ' counter(page) ' de ' counter(pages);
      font-family: 'Segoe UI', Arial, sans-serif;
      font-size: 7.5pt;
      color: #1e293b;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      border-top: 0.5pt solid #cbd5e1;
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
    font-size: 9.15pt;
    line-height: 1.45;
    font-variant-numeric: tabular-nums;
    background: #ffffff;
  }

  /* ===== PORTADA EDITORIAL FULL-BLEED ===== */
  .cover {
    width: 8.5in;
    height: 11in;
    background: linear-gradient(160deg, #070e1d 0%, #0b162c 56%, #10203d 100%);
    color: #f8fafc;
    position: relative;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 0.78in 0.72in 0.66in 0.72in;
    page-break-after: always;
  }
  .cover::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 5pt;
    background: linear-gradient(90deg, #2563eb 0%, #38bdf8 62%, #10b981 100%);
    z-index: 3;
  }
  .cover::after {
    content: '';
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgba(148, 163, 184, 0.05) 1px, transparent 1px),
      linear-gradient(90deg, rgba(148, 163, 184, 0.05) 1px, transparent 1px);
    background-size: 0.42in 0.42in;
    pointer-events: none;
    z-index: 1;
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
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(148, 163, 184, 0.34);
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
    font-size: 8.2pt;
    font-weight: 700;
    letter-spacing: 0.08em;
    vertical-align: middle;
  }
  .brand-sub {
    font-size: 9pt;
    color: #cbd5e1;
    margin-top: 2px;
  }
  .cover-pill {
    display: inline-block;
    padding: 4.5px 13px;
    border-radius: 4px;
    background: rgba(37, 99, 235, 0.24);
    border: 1px solid rgba(96, 165, 250, 0.5);
    color: #bfdbfe;
    font-size: 8pt;
    font-weight: 700;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    margin-bottom: 18px;
  }
  .cover-title {
    font-size: 34pt;
    font-weight: 800;
    line-height: 1.1;
    letter-spacing: -0.025em;
    margin: 0 0 16px 0;
    color: #ffffff;
    text-wrap: balance;
  }
  .cover-title span {
    color: #60a5fa;
  }
  .cover-desc {
    font-size: 11pt;
    line-height: 1.54;
    color: #e2e8f0;
    max-width: 6.45in;
    margin: 0 0 28px 0;
    text-wrap: pretty;
  }
  .cover-pillars {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 12px;
    margin-top: 8px;
  }
  .pillar {
    background: rgba(15, 23, 42, 0.82);
    border: 1px solid rgba(148, 163, 184, 0.24);
    border-left: 3px solid #3b82f6;
    border-radius: 9px;
    padding: 13px 15px;
  }
  .pillar-title {
    font-size: 9.4pt;
    font-weight: 700;
    color: #f8fafc;
    margin-bottom: 4px;
    text-wrap: balance;
  }
  .pillar-text {
    font-size: 8.3pt;
    color: #cbd5e1;
    line-height: 1.42;
    text-wrap: pretty;
  }
  .cover-footer {
    border-top: 1px solid rgba(148, 163, 184, 0.3);
    padding-top: 15px;
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 20px;
    font-size: 8.2pt;
    line-height: 1.45;
    color: #cbd5e1;
  }
  .cover-footer strong {
    color: #f8fafc;
  }

  /* ===== CONTENIDO Y ESCALA UNIFORME ===== */
  .page-break {
    page-break-before: always;
  }

  .chapter-header {
    border-bottom: 2px solid #2563eb;
    padding-bottom: 5px;
    margin: 0 0 9px 0;
    break-after: avoid;
  }
  .chapter-kicker {
    font-size: 7.4pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: #1d4ed8;
    margin-bottom: 2px;
  }
  h1.chapter-title {
    font-size: 15pt;
    font-weight: 800;
    color: #0a1120;
    margin: 0;
    letter-spacing: -0.015em;
    line-height: 1.22;
    text-wrap: balance;
  }
  h2 {
    font-size: 10.5pt;
    font-weight: 700;
    color: #0f172a;
    margin: 9px 0 4px 0;
    line-height: 1.28;
    break-after: avoid;
    text-wrap: balance;
  }
  h3 {
    font-size: 9.4pt;
    font-weight: 700;
    color: #1e293b;
    margin: 7px 0 3px 0;
    break-after: avoid;
    text-wrap: balance;
  }
  p {
    margin: 0 0 6px 0;
    color: #334155;
    text-wrap: pretty;
  }
  ul, ol {
    margin: 4px 0 8px 0;
    padding-left: 17px;
    color: #334155;
  }
  li {
    margin-bottom: 3px;
    text-wrap: pretty;
  }

  /* ===== ÍNDICE INTERACTIVO ===== */
  .toc-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin-top: 9px;
  }
  a.toc-card {
    display: block;
    text-decoration: none;
    color: inherit;
    border: 1px solid #cbd5e1;
    border-radius: 9px;
    padding: 8.5px 11.5px;
    background: #f8fafc;
    break-inside: avoid;
  }
  .toc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 3px;
  }
  .toc-num {
    display: inline-block;
    font-size: 7.2pt;
    font-weight: 800;
    color: #1d4ed8;
    background: #dbeafe;
    padding: 1px 7px;
    border-radius: 999px;
    font-variant-numeric: tabular-nums;
  }
  .toc-page {
    font-size: 7.3pt;
    font-weight: 700;
    color: #475569;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .toc-title {
    font-size: 9.15pt;
    font-weight: 700;
    color: #0f172a;
    margin-bottom: 2px;
    text-wrap: balance;
  }
  .toc-desc {
    font-size: 7.85pt;
    color: #475569;
    line-height: 1.35;
    text-wrap: pretty;
  }

  /* ===== CALLOUTS & PASOS ===== */
  .callout {
    border-radius: 8px;
    padding: 7.5px 11px;
    margin: 6px 0 8px 0;
    font-size: 8.25pt;
    line-height: 1.4;
    break-inside: avoid;
    text-wrap: pretty;
  }
  .callout-blue {
    background: #eff6ff;
    border-left: 3.5px solid #2563eb;
    color: #1e3a8a;
  }
  .callout-emerald {
    background: #ecfdf5;
    border-left: 3.5px solid #059669;
    color: #064e3b;
  }
  .callout-amber {
    background: #fffbeb;
    border-left: 3.5px solid #d97706;
    color: #78350f;
  }
  .callout-title {
    font-weight: 800;
    margin-bottom: 2px;
    font-size: 8.45pt;
    text-wrap: balance;
  }

  .step-list {
    list-style: none;
    padding: 0;
    margin: 5px 0 8px 0;
  }
  .step-list li {
    display: flex;
    gap: 9px;
    align-items: flex-start;
    padding: 6px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    background: #ffffff;
    margin-bottom: 4.5px;
    font-size: 8.6pt;
    line-height: 1.4;
    break-inside: avoid;
  }
  .step-num {
    flex-shrink: 0;
    width: 21px;
    height: 21px;
    border-radius: 5px;
    background: #0f172a;
    color: #ffffff;
    font-size: 8.1pt;
    font-weight: 800;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-top: 1px;
    font-variant-numeric: tabular-nums;
  }
  .step-list-compact {
    margin: 3px 0 6px 0;
  }
  .step-list-compact li {
    padding: 4.5px 9px;
    margin-bottom: 3.5px;
    font-size: 8.2pt;
    line-height: 1.34;
  }
  .step-list-compact .step-num {
    width: 19px;
    height: 19px;
    font-size: 7.7pt;
  }
  .step-body strong {
    color: #0f172a;
  }

  .card-grid-2 {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 8px;
    margin: 5px 0 8px 0;
  }
  .card-grid-3 {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 7px;
    margin: 5px 0 8px 0;
  }
  .info-card {
    border: 1px solid #cbd5e1;
    border-radius: 9px;
    padding: 7.5px 10px;
    background: #f8fafc;
    break-inside: avoid;
  }
  .info-card-title {
    font-size: 8.85pt;
    font-weight: 700;
    color: #0f172a;
    margin-bottom: 3px;
    text-wrap: balance;
  }
  .info-card p {
    font-size: 8.05pt;
    line-height: 1.38;
    margin: 0;
    color: #334155;
    text-wrap: pretty;
  }

  /* ===== TABLAS EDITORIALES DE LIBRO CONTABLE ===== */
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 5px 0 8px 0;
    font-size: 8.1pt;
    font-variant-numeric: tabular-nums;
    border-top: 1.5pt solid #0f172a;
    border-bottom: 1pt solid #cbd5e1;
  }
  thead th {
    background: #f1f5f9;
    color: #0f172a;
    text-align: left;
    padding: 4.8px 8px;
    font-weight: 800;
    font-size: 7.3pt;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    border-bottom: 1pt solid #94a3b8;
  }
  tbody td {
    padding: 4.1px 8px;
    border-bottom: 0.5pt solid #e2e8f0;
    vertical-align: top;
    color: #1e293b;
    line-height: 1.36;
    text-wrap: pretty;
  }
  tbody tr:last-child td {
    border-bottom: none;
  }
  tbody tr:nth-child(even) {
    background: #f8fafc;
  }
  tr {
    break-inside: avoid;
  }
  table.table-compact {
    font-size: 7.7pt;
    margin: 3px 0 6px 0;
  }
  table.table-compact thead th {
    padding: 3.6px 7px;
    font-size: 7.05pt;
  }
  table.table-compact tbody td {
    padding: 2.85px 7px;
    line-height: 1.3;
  }

  /* ===== ATAJOS Y CÓDIGOS SIN CORTES ROTOS ===== */
  .kbd-combo,
  .nowrap {
    white-space: nowrap;
  }
  kbd {
    display: inline-block;
    padding: 1px 4.5px;
    font-family: Consolas, 'Courier New', monospace;
    font-size: 7.45pt;
    line-height: 1.15;
    vertical-align: 0.5px;
    font-weight: 700;
    color: #0f172a;
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-bottom-width: 1.75px;
    border-radius: 4px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  code {
    font-family: Consolas, 'Courier New', monospace;
    font-size: 7.9pt;
    line-height: 1.15;
    background: #f1f5f9;
    color: #1e40af;
    border: 0.5pt solid #e2e8f0;
    padding: 0.5px 4px;
    border-radius: 3.5px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .badge {
    display: inline-block;
    padding: 1.5px 7px;
    border-radius: 999px;
    font-size: 7.15pt;
    font-weight: 700;
    white-space: nowrap;
  }
  .badge-blue { background: #dbeafe; color: #1e40af; }
  .badge-emerald { background: #d1fae5; color: #065f46; }
  .badge-amber { background: #fef3c7; color: #92400e; }
  .badge-slate { background: #e2e8f0; color: #1e293b; }

  /* ===== FLUJO MENSUAL CON CONECTORES ===== */
  .flow-strip {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 8px 0 10px 0;
    break-inside: avoid;
  }
  .flow-step {
    flex: 1;
    border: 1px solid #bfdbfe;
    border-top: 2.5px solid #2563eb;
    background: #eff6ff;
    border-radius: 8px;
    padding: 8px 7px;
    text-align: center;
  }
  .flow-arrow {
    flex-shrink: 0;
    color: #2563eb;
    font-size: 12pt;
    font-weight: 800;
    line-height: 1;
    padding: 0 1px;
  }
  .flow-step-num {
    font-size: 7pt;
    font-weight: 800;
    color: #1d4ed8;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .flow-step-label {
    font-size: 8.3pt;
    font-weight: 700;
    color: #0f172a;
    margin: 2px 0;
    text-wrap: balance;
  }
  .flow-step-sub {
    font-size: 7.2pt;
    color: #334155;
    line-height: 1.28;
  }

  .checklist {
    list-style: none;
    padding: 0;
    margin: 3px 0 7px 0;
  }
  .checklist li {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 3.2px 7px;
    border-bottom: 0.5pt dashed #cbd5e1;
    font-size: 8.05pt;
    line-height: 1.36;
    break-inside: avoid;
    text-wrap: pretty;
  }
  .chk-box {
    width: 12.5px;
    height: 12.5px;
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
      ${logoDataUri ? `<img src="${logoDataUri}" alt="LibrePaq Pro" width="52" height="52" class="cover-logo" />` : ''}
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
        <div class="pillar-title">2. Bóveda ADD, Descarga Automática SAT y 3-Vías</div>
        <div class="pillar-text">Descarga programada con aviso por correo, revalidación SAT &lt;24&nbsp;h, Metadata <code>.txt</code>, 69-B, TC&nbsp;DOF y Amarre 3-Vías.</div>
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
        Normativa SAT: CFDI&nbsp;4.0 • Pagos&nbsp;2.0 • Nómina&nbsp;1.2 • Anexo&nbsp;24 • Art.&nbsp;20&nbsp;CFF • Art.&nbsp;151/152&nbsp;LISR
      </div>
      <div style="text-align: right; white-space: nowrap;">
        <strong>librepaq.com</strong><br />
        Horario Oficial del Centro de México&nbsp;(CDMX)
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
  <a class="toc-card" href="#cap-1">
    <div class="toc-head"><span class="toc-num">Capítulo 1</span><span class="toc-page">Pág.&nbsp;3</span></div>
    <div class="toc-title">Registro, Acceso y los 8 Módulos</div>
    <div class="toc-desc">Creación de cuenta, alcance contable, multi-RFC, periodos P01–P13, candado SAT y mapa <span class="nowrap">Alt+1 – Alt+8</span>.</div>
  </a>
  <a class="toc-card" href="#cap-2">
    <div class="toc-head"><span class="toc-num">Capítulo 2</span><span class="toc-page">Pág.&nbsp;4</span></div>
    <div class="toc-title">Alta de Empresa y Migración CONTPAQi®</div>
    <div class="toc-desc">Asistente de 5 pasos (CSF PDF/XML) y migración CONTPAQi® en 3 pasos (catálogo, pólizas PL.xml/TXT y cuadre).</div>
  </a>
  <a class="toc-card" href="#cap-3">
    <div class="toc-head"><span class="toc-num">Capítulo 3</span><span class="toc-page">Pág.&nbsp;5</span></div>
    <div class="toc-title">Tablero Fiscal, Amarre 3-Vías y Portal Cliente</div>
    <div class="toc-desc">KPIs, ciclo de cierre multi-banco, cruce <span class="nowrap">ADD ↔ Libros ↔ DIOT</span> y vista ejecutiva Cliente (Solo lectura).</div>
  </a>
  <a class="toc-card" href="#cap-4">
    <div class="toc-head"><span class="toc-num">Capítulo 4</span><span class="toc-page">Pág.&nbsp;6</span></div>
    <div class="toc-title">Bóveda Digital (ADD) y Vigilancia SAT</div>
    <div class="toc-desc">Descarga automática con aviso por correo, revalidación &lt;24&nbsp;h, Metadata .txt, 69-B, TC&nbsp;DOF y exportación .zip/Excel.</div>
  </a>
  <a class="toc-card" href="#cap-5">
    <div class="toc-head"><span class="toc-num">Capítulo 5</span><span class="toc-page">Pág.&nbsp;7</span></div>
    <div class="toc-title">Auto-Póliza, Plantillas, Aprobación y Pólizas</div>
    <div class="toc-desc">Reglas por RFC/801, pre-pólizas, importación masiva, aprobación (Borrador → Revisada → Aprobada), P13 y Asamblea P01.</div>
  </a>
  <a class="toc-card" href="#cap-6">
    <div class="toc-head"><span class="toc-num">Capítulo 6</span><span class="toc-page">Pág.&nbsp;8</span></div>
    <div class="toc-title">Catálogo Anexo 24, Reclasificación y Mayor</div>
    <div class="toc-desc">Árbol SAT, importación CSV/TXT/XML, reclasificación masiva de movimientos y Libro Mayor instantáneo.</div>
  </a>
  <a class="toc-card" href="#cap-7">
    <div class="toc-head"><span class="toc-num">Capítulo 7</span><span class="toc-page">Pág.&nbsp;9</span></div>
    <div class="toc-title">Bancos, DIOT 54 Campos, Nómina y Día 17</div>
    <div class="toc-desc">PDF con IA, conciliación N:M y pólizas desde banco, DIOT 2025/2026, Activos/Bajas, CxC/CxP, Nómina/ISN, Inventario y Guía DyP.</div>
  </a>
  <a class="toc-card" href="#cap-8">
    <div class="toc-head"><span class="toc-num">Capítulo 8</span><span class="toc-page">Págs.&nbsp;10–11</span></div>
    <div class="toc-title">Estados NIF, Auxiliares, Anexo 24, Anual y 605</div>
    <div class="toc-desc">4 Estados NIF + 12 col., Auxiliares/Diario, 5 XML Anexo 24 con validador XSD, Dossier, Declaración Anual y Régimen 605.</div>
  </a>
  <a class="toc-card" href="#cap-9">
    <div class="toc-head"><span class="toc-num">Capítulo 9</span><span class="toc-page">Pág.&nbsp;12</span></div>
    <div class="toc-title">Monitor Despacho, Configuración, Equipo y Respaldos</div>
    <div class="toc-desc">Semáforo multi-cliente (Alt+8), Segmentos de Negocio, e.firma automática, roles/bitácora y respaldos integrales.</div>
  </a>
  <a class="toc-card" href="#cap-10">
    <div class="toc-head"><span class="toc-num">Capítulo 10</span><span class="toc-page">Pág.&nbsp;13</span></div>
    <div class="toc-title">Atajos de Teclado y Listas de Verificación</div>
    <div class="toc-desc">Tabla maestra (<span class="nowrap">Alt+1 – Alt+8</span>, Ctrl+S, ?, Ctrl+D, + / -) y checklists de arranque y cierre mensual.</div>
  </a>
</div>

<h2>Flujo de Trabajo Mensual en LibrePaq Pro</h2>
<div class="flow-strip">
  <div class="flow-step">
    <div class="flow-step-num">Paso 1</div>
    <div class="flow-step-label">Descarga / Carga</div>
    <div class="flow-step-sub">XML CFDI&nbsp;4.0 al ADD</div>
  </div>
  <div class="flow-arrow" aria-hidden="true">→</div>
  <div class="flow-step">
    <div class="flow-step-num">Paso 2</div>
    <div class="flow-step-label">Auto-Póliza</div>
    <div class="flow-step-sub">Contabilización cuadrada</div>
  </div>
  <div class="flow-arrow" aria-hidden="true">→</div>
  <div class="flow-step">
    <div class="flow-step-num">Paso 3</div>
    <div class="flow-step-label">Bancos y DIOT</div>
    <div class="flow-step-sub">Conciliación y proveedores</div>
  </div>
  <div class="flow-arrow" aria-hidden="true">→</div>
  <div class="flow-step">
    <div class="flow-step-num">Paso 4</div>
    <div class="flow-step-label">Cédula Día 17</div>
    <div class="flow-step-sub">Determinación ISR e IVA</div>
  </div>
  <div class="flow-arrow" aria-hidden="true">→</div>
  <div class="flow-step">
    <div class="flow-step-num">Paso 5</div>
    <div class="flow-step-label">Reportes y Cierre</div>
    <div class="flow-step-sub">Anexo&nbsp;24, Excel y Candado</div>
  </div>
</div>

<!-- ==================== CAPÍTULO 1 ==================== -->
<div class="page-break"></div>
<div id="cap-1" class="chapter-header">
  <div class="chapter-kicker">Capítulo 1</div>
  <h1 class="chapter-title">Registro, Acceso y Conceptos Clave</h1>
</div>

<h2>1.1 Creación de Cuenta e Inicio de Sesión</h2>
<p>
  Ingresa a <strong>https://librepaq.com</strong> desde cualquier navegador moderno (Chrome, Edge, Safari o Firefox). Funciona directo en la nube desde Windows, Mac o móvil, sin instalaciones ni servidores locales.
</p>
<ol class="step-list step-list-compact">
  <li>
    <div class="step-num">1</div>
    <div class="step-body"><strong>Elige tu método de acceso:</strong> haz clic en <em>Iniciar Sesión / Crear Cuenta</em>. Accede en un clic con <strong>Continuar con Google</strong> o regístrate con tu correo electrónico y contraseña.</div>
  </li>
  <li>
    <div class="step-num">2</div>
    <div class="step-body"><strong>Confirma tu correo (registro tradicional):</strong> si te registraste con correo y contraseña, abre el enlace de confirmación en tu bandeja de entrada para activar tu despacho en la nube.</div>
  </li>
  <li>
    <div class="step-num">3</div>
    <div class="step-body"><strong>Recuperación segura:</strong> si olvidas tu contraseña, usa <em>¿Olvidaste tu contraseña?</em> dentro de la ventana de acceso para recibir un enlace de restablecimiento.</div>
  </li>
</ol>

<h2>1.2 Entorno Multi-RFC, Periodos y Alcance Contable</h2>
<div class="card-grid-3">
  <div class="info-card">
    <div class="info-card-title">Despacho Multi-RFC (<span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>E</kbd></span>)</div>
    <p>Administra múltiples personas físicas o morales bajo una sola cuenta. Cada empresa mantiene su bóveda, catálogo, pólizas y bancos aislados.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Periodos P01–P12 y P13</div>
    <p>Cambia de mes desde la barra superior o con <span class="kbd-combo"><kbd>Alt</kbd>+<kbd>[</kbd></span> y <span class="kbd-combo"><kbd>Alt</kbd>+<kbd>]</kbd></span>. Incluye <strong>Periodo&nbsp;13</strong> para el cierre anual del ejercicio.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Horario Oficial CDMX</div>
    <p>Todas las fechas calendario, vencimientos del Día&nbsp;17 y rangos de descarga SAT operan sobre el <strong>Horario del Centro de México&nbsp;(CDMX)</strong>.</p>
  </div>
</div>
<div class="callout callout-emerald">
  <div class="callout-title">Alcance Contable-Fiscal de LibrePaq Pro</div>
  LibrePaq integra, contabiliza y audita los <strong>CFDIs&nbsp;4.0 ya timbrados</strong> (descargados automáticamente del SAT con tu e.firma o emitidos en el facturador o sistema de nómina de la empresa), sin requerir servidores locales ni VPN. No sustituye al PAC emisor de facturas, al cálculo laboral de prenómina/SUA ni al control de almacén por producto.
</div>

<h2>1.3 Mapa de los 8 Módulos Principales</h2>
<table class="table-compact">
  <thead>
    <tr>
      <th style="width: 11%;">Atajo</th>
      <th style="width: 26%;">Módulo</th>
      <th>Función Principal</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>1</kbd></span></td>
      <td><strong>Tablero Fiscal</strong></td>
      <td>KPIs del mes, ruta de arranque, ciclo de cierre multi-banco, Amarre 3-Vías y Portal Cliente.</td>
    </tr>
    <tr>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>2</kbd></span></td>
      <td><strong>Bóveda Digital (ADD)</strong></td>
      <td>Descarga masiva y programada SAT, revalidación &lt;24&nbsp;h, Metadata <code>.txt</code>, Padrón 69-B y Auto-Póliza.</td>
    </tr>
    <tr>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>3</kbd></span></td>
      <td><strong>Pólizas Contables</strong></td>
      <td>Ingresos, Egresos, Diario y P13, plantillas, importación masiva, aprobación, Asamblea P01 y No Deducibles (801).</td>
    </tr>
    <tr>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>4</kbd></span></td>
      <td><strong>Catálogo de Cuentas</strong></td>
      <td>Árbol Anexo&nbsp;24, importación <code>CSV</code>/<code>TXT</code>/<code>XML</code>, reclasificación masiva de movimientos y Libro Mayor.</td>
    </tr>
    <tr>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>5</kbd></span></td>
      <td><strong>Bancos, DIOT y Fiscal</strong></td>
      <td>Conciliación IA (1:1, Varios a 1, N:M), DIOT 54 campos, 69-B, Activos/Bajas, Día&nbsp;17 (Guía DyP), CxC/CxP, Nómina e Inventario.</td>
    </tr>
    <tr>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>6</kbd></span></td>
      <td><strong>Estados Financieros</strong></td>
      <td>4 Estados NIF + 12&nbsp;col., Auxiliares y Diario General, 5 XML Anexo&nbsp;24 (XSD), Dossier y Declaración Anual.</td>
    </tr>
    <tr>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>7</kbd></span></td>
      <td><strong>Configuración y Empresa</strong></td>
      <td>Directorio multi-RFC, Empresa y Reglas (incl. Segmentos), e.firma automática, Día&nbsp;17, Respaldos/CONTPAQi® y Equipo.</td>
    </tr>
    <tr>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>8</kbd></span></td>
      <td><strong>Monitor Despacho</strong></td>
      <td>Tablero semáforo multi-cliente: cierre mensual, CFDIs pendientes, alertas EFOS 69-B, bancos, Día&nbsp;17 y vigencia de e.firma por RFC.</td>
    </tr>
  </tbody>
</table>

<div class="callout callout-blue" style="margin-bottom: 0;">
  <div class="callout-title">Consejo de Productividad: Buscador Rápido (<span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>K</kbd></span>), Candado y Portal Cliente (Solo Lectura)</div>
  Presiona <span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>K</kbd></span> en cualquier pantalla para buscar cuentas, saltar entre módulos o ejecutar acciones sin soltar el teclado. Activa el <strong>Candado de Periodo</strong> desde la cabecera o en <em>Configuración y Empresa</em> al cerrar un mes ante el SAT. Si ingresas con rol <strong>Cliente (Solo lectura)</strong>, verás el aviso superior y accederás al portal ejecutivo de consulta sin riesgo de alterar la contabilidad.
</div>

<!-- ==================== CAPÍTULO 2 ==================== -->
<div class="page-break"></div>
<div id="cap-2" class="chapter-header">
  <div class="chapter-kicker">Capítulo 2</div>
  <h1 class="chapter-title">Alta de tu Primera Empresa Fiscal (Asistente de 5 Pasos)</h1>
</div>

<p>
  Al ingresar por primera vez con tu cuenta nueva, verás la pantalla de bienvenida para registrar tu primera empresa fiscal. También puedes agregar más empresas en cualquier momento desde el selector de empresa (<span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>E</kbd></span>) o desde <strong>Configuración y Empresa → 1. Directorio</strong>.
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
<div id="cap-3" class="chapter-header">
  <div class="chapter-kicker">Capítulo 3</div>
  <h1 class="chapter-title">Tablero Fiscal (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>1</kbd></span>) y Ciclo de Cierre Mensual</h1>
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
      <td>Que todos los CFDIs Emitidos y Recibidos de Ingreso/Egreso del mes tengan póliza contable asociada (excluyendo traslados en <code>$0.00</code> y cancelados).</td>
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
      <td><strong>Amarre Integral 3-Vías<br /><span class="nowrap">(ADD&nbsp;↔&nbsp;Libros&nbsp;↔&nbsp;DIOT)</span></strong></td>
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
<div id="cap-4" class="chapter-header">
  <div class="chapter-kicker">Capítulo 4</div>
  <h1 class="chapter-title">Bóveda Digital (ADD) y Descarga Masiva SAT (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>2</kbd></span>)</h1>
</div>

<p>
  El módulo <strong>Bóveda Digital (ADD)</strong> centraliza todos los comprobantes <strong>CFDI&nbsp;4.0</strong> (Ingresos, Egresos/Notas de Crédito, Complementos de Pagos&nbsp;2.0, Nómina&nbsp;1.2 y Traslados) y los conecta directamente con tu contabilidad y validaciones fiscales ante el SAT.
</p>

<h2>4.1 Dos Formas de Alimentar tu Bóveda ADD</h2>
<div class="card-grid-2">
  <div class="info-card">
    <div class="info-card-title">A. Carga Manual (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>U</kbd></span>), Extranjeros (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>S</kbd></span>) y Exportación</div>
    <p>Arrastra <code>.xml</code> o <code>.zip</code> (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>U</kbd></span>) o registra comprobantes sin CFDI (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>S</kbd></span>: <em>Extranjero</em> o <em>Gasto Sin CFDI</em>) con sugerencia automática del <strong>Tipo de Cambio DOF</strong>. Exporta en 1 clic los comprobantes filtrados con <strong>Exportar Excel</strong> o <strong>Descargar XML&nbsp;(<code>.zip</code>)</strong>.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">B. Descarga SAT Bajo Demanda y Automática por Correo</div>
    <p>Solicita descargas de <em>Recibidos</em>, <em>Emitidos</em> o <strong>Ambos</strong> con tu e.firma. Además, activa la <strong>Descarga Automática SAT</strong> (<em>Semanal + Cierre de mes</em>, <em>Quincenal</em> o <em>Diaria</em>): consulta días cerrados respetando candados de periodo y envía <strong>aviso automático por correo</strong> cuando llegan nuevos XMLs.</p>
  </div>
</div>

<div class="callout callout-emerald">
  <div class="callout-title">Fecha Efectiva (REP / Nómina) y Exclusión de CFDI Bancarios Neto <code>$0.00</code></div>
  Los <strong>Complementos de Pago (Tipo&nbsp;P)</strong> y <strong>Nóminas (Tipo&nbsp;N)</strong> se clasifican automáticamente en el periodo de su <strong>fecha real de pago (<code>fechaPago</code>)</strong> tanto en el Tablero Fiscal como en la Bóveda ADD. Además, los CFDIs bancarios con neto <code>$0.00</code> y los recibos de nómina recibidos se excluyen de <em>Por Contabilizar</em> para evitar falsos pendientes.
</div>

<h2>4.2 Vigilancia SAT (&lt;24&nbsp;h), Metadata <code>.txt</code>, Padrón 69-B y Visor CFDI&nbsp;4.0</h2>
<ul style="font-size: 8.6pt; line-height: 1.42; margin-bottom: 7px;">
  <li><strong>Revalidación continua de vigencia SAT y Validar en Lote:</strong> además de <strong>Validar SAT en Lote</strong> y el botón <strong>Localizar cancelado</strong>, la nube revalida continuamente tus CFDI (el cierre de periodo verifica evidencia SAT reciente <strong>&lt;24&nbsp;h</strong> sin discrepancias pendientes). Los CFDIs <code>CANCELADO</code> o de Traslado (<code>T</code>) quedan bloqueados contra contabilización accidental.</li>
  <li><strong>Conciliar Metadata SAT (<code>.txt</code>):</strong> audita en modo solo lectura archivos oficiales de metadatos del SAT contra tu Bóveda ADD para detectar comprobantes faltantes o cambios de estatus antes de declarar.</li>
  <li><strong>Padrón 69-B completo en la nube:</strong> cada RFC emisor o receptor se cruza automáticamente contra el padrón oficial del <strong>Artículo&nbsp;69-B del CFF (EFOS)</strong>, mostrando alertas preventivas en la tabla, en la vista previa y al contabilizar.</li>
  <li><strong>Visor CFDI&nbsp;4.0 y teclado rápido:</strong> abre la vista previa para validar dígito verificador del RFC, detalle XML, <strong>Sello Digital real</strong> o consultar en el SAT. Filtra por periodo, tipo o método (<code>PUE</code>/<code>PPD</code>), busca con <kbd>/</kbd> o <span class="kbd-combo"><kbd>Alt</kbd>+<kbd>F</kbd></span>, selecciona filas con <kbd>Espacio</kbd> o <span class="kbd-combo"><kbd>Shift</kbd>+<kbd>Espacio</kbd></span> y abre el visor con <kbd>Enter</kbd>.</li>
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
<div id="cap-5" class="chapter-header">
  <div class="chapter-kicker">Capítulo 5</div>
  <h1 class="chapter-title">Auto-Póliza Inteligente, Reglas Aprendidas y Pólizas (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>3</kbd></span>)</h1>
</div>

<p>
  Combina la automatización de <strong>reglas contables aprendidas</strong> con la captura ergonómica de <strong>Pólizas Contables</strong> (<em>Ingreso</em>, <em>Egreso</em>, <em>Diario</em> y <em>Periodo&nbsp;13 de Cierre</em>). El sistema impide guardar pólizas descuadradas, asegurando equilibrio estricto (<em>Debe = Haber</em>).
</p>

<h2>5.1 Reglas Aprendidas por RFC / ClaveProdServ y No Deducibles (801)</h2>
<div class="card-grid-2">
  <div class="info-card">
    <div class="info-card-title">Reglas Recordadas por RFC y ClaveProdServ</div>
    <p>Al contabilizar un CFDI en la Bóveda ADD, activa <strong>Recordar regla contable para este RFC</strong> para automatizar facturas futuras. También puedes crear y priorizar reglas desde <em>Configuración y Empresa → 2. Empresa y Reglas</em>.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">División Automática a No Deducibles (801)</div>
    <p>En gastos parcialmente deducibles (<strong>Art.&nbsp;28&nbsp;LISR</strong>), elige el <strong>% Deducible</strong> (<code>100%</code>, <code>50%</code>, <code>25%</code>, <code>10%</code> o <code>0%</code>). El reparto se refleja en la vista previa y se aplica al contabilizar (incluso sin guardar regla permanente).</p>
  </div>
</div>

<h2>5.2 Captura Manual de Póliza Paso a Paso (Sin Soltar el Teclado)</h2>
<ol class="step-list step-list-compact">
  <li>
    <div class="step-num">1</div>
    <div class="step-body"><strong>Abre el editor (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>N</kbd></span> o <kbd>Insert</kbd>):</strong> elige tipo de póliza, fecha dentro del periodo activo y concepto. El folio consecutivo se asigna automáticamente.</div>
  </li>
  <li>
    <div class="step-num">2</div>
    <div class="step-body"><strong>Asientos Tipo y captura rápida:</strong> dentro del editor presiona <span class="kbd-combo"><kbd>Alt</kbd>+<kbd>1</kbd></span> (Gasto), <span class="kbd-combo"><kbd>Alt</kbd>+<kbd>2</kbd></span> (Venta) o <span class="kbd-combo"><kbd>Alt</kbd>+<kbd>3</kbd></span> (Provisión). Navega con <kbd>Tab</kbd>, busca cuentas con <kbd>F2</kbd>, copia el concepto superior con <span class="kbd-combo"><kbd>"</kbd>/<kbd>F3</kbd></span>, desglosa <strong>IVA 16%</strong> con <kbd>F4</kbd> y auto-cuadra con <kbd>=</kbd> o <kbd>Espacio</kbd>.</div>
  </li>
  <li>
    <div class="step-num">3</div>
    <div class="step-body"><strong>Vincula CFDI / Pedimento y guarda (<span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>Enter</kbd></span> o <span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>S</kbd></span>):</strong> asocia UUIDs o captura un <strong>Pedimento Aduanal</strong> (<code>A1</code> / <code>IN</code> con IVA y DTA); con diferencia <code>$0.00</code>, presiona <span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>Enter</kbd></span> o <span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>S</kbd></span> para guardar.</div>
  </li>
</ol>

<h2>5.3 Herramientas Avanzadas en el Listado de Pólizas</h2>
<table class="table-compact">
  <thead>
    <tr>
      <th style="width: 29%;">Herramienta</th>
      <th>Descripción y Beneficio</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>Pre-pólizas e Importación Masiva</strong></td>
      <td>Crea asientos recurrentes con <strong>Pre-pólizas / Plantillas</strong> en 1 clic o realiza carga masiva validada desde <code>CSV</code>, <code>XLSX</code>, <code>TXT</code> o <code>PL.xml</code>.</td>
    </tr>
    <tr>
      <td><strong>Duplicar (<span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>D</kbd></span>), Revertir y PDF</strong></td>
      <td>Clona pólizas recurrentes con nuevo folio, genera <strong>reversión automática</strong> en el periodo abierto o descarga <strong>Impresión / PDF Formal</strong> y CSV.</td>
    </tr>
    <tr>
      <td><strong>Filtros, Compacto y Libro Mayor</strong></td>
      <td>Filtra por tipo, origen o texto; activa <em>Modo Compacto</em> y haz clic en cualquier cuenta para abrir su auxiliar histórico al instante.</td>
    </tr>
    <tr>
      <td><strong>Cierre Anual (P13) y Asamblea (P01)</strong></td>
      <td><strong>Cierre Anual (Mes&nbsp;13)</strong> salda ingresos, costos y gastos contra <em>Resultado del Ejercicio</em> (<code>305-01-001</code> / <code>305-02-001</code>). En Enero usa <strong>Traspaso Asamblea (P01)</strong> para moverlo a <em>Resultados de Ejercicios Anteriores</em> (<code>301-02-001</code>) sin doble conteo.</td>
    </tr>
    <tr>
      <td><strong>Flujo de Aprobación y Segmentos</strong></td>
      <td>Gestiona el estatus <em>Borrador</em>, <em>Revisada</em> o <em>Aprobada</em> (las pólizas <em>Aprobada</em> quedan bloqueadas contra edición o borrado para el rol <strong>Auxiliar</strong>) y clasifica por <strong>Segmento de Negocio</strong>.</td>
    </tr>
    <tr>
      <td><strong>Vista Multi-Periodo Cronológica</strong></td>
      <td>Al consultar todo el ejercicio, ordena cronológicamente por periodo y fecha descendente con separadores mensuales (ej. <code>P01&nbsp;·&nbsp;EGRESO&nbsp;#9</code>).</td>
    </tr>
  </tbody>
</table>

<!-- ==================== CAPÍTULO 6 ==================== -->
<div class="page-break"></div>
<div id="cap-6" class="chapter-header">
  <div class="chapter-kicker">Capítulo 6</div>
  <h1 class="chapter-title">Catálogo de Cuentas Anexo 24 y Libro Mayor (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>4</kbd></span>)</h1>
</div>

<p>
  El <strong>Catálogo de Cuentas</strong> organiza la estructura contable de tu empresa conforme a la taxonomía del <strong>Anexo&nbsp;24 del SAT</strong> (ya sea en modalidad General o Simplificada RESICO), manteniendo visibles los saldos acumulados y movimientos del periodo activo.
</p>

<div class="card-grid-2">
  <div class="info-card">
    <div class="info-card-title">Alta y Subcuentas (<kbd>Insert</kbd> / <span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>D</kbd></span>)</div>
    <p>Selecciona una cuenta acumuladora y presiona <kbd>Insert</kbd> o <span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>D</kbd></span> (subcuenta inmediata) —o <span class="kbd-combo"><kbd>Alt</kbd>+<kbd>N</kbd></span> para cuenta nueva—. El sistema sugiere el siguiente código consecutivo respetando tu jerarquía (ej. <code>105-01-002</code>) y heredando tipo y naturaleza.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Navegación en Árbol y Filtros</div>
    <p>Busca con <kbd>F3</kbd>, muévete con <span class="kbd-combo"><kbd>↑</kbd>/<kbd>↓</kbd></span>, pliega o despliega con <span class="kbd-combo"><kbd>←</kbd>/<kbd>→</kbd></span>, usa <span class="kbd-combo"><kbd>+</kbd>/<kbd>-</kbd></span> para expandir o contraer todo el árbol, edita con <kbd>Enter</kbd> o <kbd>F2</kbd> y abre el auxiliar con <kbd>Espacio</kbd>. Filtra por rubro o movimientos.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Importar CSV / CONTPAQi® (TXT) / XML Anexo&nbsp;24</div>
    <p>Migra tu catálogo desde archivos <code>.csv</code>, <code>.txt</code> de CONTPAQi® o <strong>XML Anexo&nbsp;24 (<code>CT.xml</code>)</strong> con validación previa, y exporta el catálogo vigente a Excel/CSV como respaldo o plantilla.</p>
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
      <td><code>100–199</code></td>
      <td><strong>Activo</strong></td>
      <td>Bancos (<code>102</code>), Clientes (<code>105</code>), Inventarios (<code>115</code>), IVA acreditable/pendiente y Activos Fijos con depreciación acumulada.</td>
    </tr>
    <tr>
      <td><code>200–299</code></td>
      <td><strong>Pasivo</strong></td>
      <td>Proveedores (<code>201</code>), Acreedores, Impuestos por pagar (ISR/IVA/ISN/IMSS) e IVA trasladado cobrado vs. pendiente.</td>
    </tr>
    <tr>
      <td><code>300–399</code></td>
      <td><strong>Capital Contable</strong></td>
      <td>Capital social, <em>Resultados acumulados de ejercicios anteriores</em> (<code>301-02-001</code>, agrupador <code>304.01</code>) y <em>Resultado / Pérdida del Ejercicio</em> (<code>305-01-001</code> / <code>305-02-001</code>, agrupador <code>305</code>) para cierre en Periodo&nbsp;13.</td>
    </tr>
    <tr>
      <td><code>400–699</code></td>
      <td><strong>Ingresos, Costos y Gastos</strong></td>
      <td>Ventas/Servicios, Costo de Ventas (<code>501</code>), Gastos Generales (<code>601</code>), Sueldos/IMSS y cuentas vinculadas a reglas por RFC.</td>
    </tr>
    <tr>
      <td><code>801</code></td>
      <td><strong>No Deducibles</strong></td>
      <td>Cuenta receptora automática de la proporción no deducible en gastos parciales (Art.&nbsp;28&nbsp;LISR) y conciliación fiscal anual.</td>
    </tr>
  </tbody>
</table>

<div class="callout callout-blue">
  <div class="callout-title">Protección de Cuentas con Movimientos, Inventarios (115) y Confirmación Segura</div>
  Las cuentas con movimientos quedan protegidas contra eliminación accidental, los catálogos incluyen cuentas base de <strong>Almacén / Inventarios (<code>115-00-000</code> y <code>115-01-001</code>)</strong> para Costo de Ventas, y toda eliminación de cuenta en el árbol solicita confirmación en línea antes de ejecutarse.
</div>

<!-- ==================== CAPÍTULO 7 ==================== -->
<div class="page-break"></div>
<div id="cap-7" class="chapter-header">
  <div class="chapter-kicker">Capítulo 7</div>
  <h1 class="chapter-title">Bancos, CxC/CxP, Nómina, Inventario y Día 17 (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>5</kbd></span>)</h1>
</div>

<p>
  Este módulo organiza en <strong>8 pestañas</strong> la operación de tesorería, cartera PPD, nómina, inventarios y determinación de impuestos provisionales para Régimen General, Persona Física y RESICO:
</p>

<h2>7.1 Las 8 Pestañas Operativas y Tesorería</h2>
<table class="table-compact">
  <thead>
    <tr>
      <th style="width: 25%;">Pestaña / Área</th>
      <th>Capacidades prácticas paso a paso</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>1. Conciliación Bancos</strong></td>
      <td>
        <strong>Mapeador CSV Flexible</strong> o <strong>PDF Bancario con IA</strong> (hasta <code>7.5&nbsp;MB</code>). Concilia <strong>1:1</strong>, <strong>Varios a 1</strong> y <strong>N:M</strong>, y <strong>genera pólizas directamente desde líneas del estado de cuenta</strong>.
      </td>
    </tr>
    <tr>
      <td><strong>2. DIOT (.txt) y 3. Padrón 69-B</strong></td>
      <td>
        Exporta el <strong>layout oficial SAT 2025/2026 de 54 campos</strong> (16%, 8% frontera Norte/Sur, 0%, exento, importaciones, IVA íntegro vs. proporcional e IVA no acreditable por causa). En <strong>Padrón 69-B</strong> gestiona terceros (<code>04</code>, <code>05</code>, <code>15</code>) y cruce EFOS.
      </td>
    </tr>
    <tr>
      <td><strong>4. Activos Fijos (INPC)</strong></td>
      <td>
        Depreciación contable y deducción fiscal actualizada (topes Art.&nbsp;36&nbsp;LISR y reglas RESICO PM), <strong>Baja / Enajenación de activos</strong>, <strong>Catálogo INPC</strong> personalizable y póliza mensual automática.
      </td>
    </tr>
    <tr>
      <td><strong>5. Cédula Día 17</strong></td>
      <td>
        ISR provisional e IVA definitivo (General, PF y RESICO), prorrateo Art.&nbsp;5&nbsp;LIVA, fluctuación USD, sincronización con <strong>Declaración Anual</strong>, pólizas de provisión y <strong>Guía DyP Casilla por Casilla (Art.&nbsp;20&nbsp;CFF)</strong> con copiado en 1 clic.
      </td>
    </tr>
    <tr>
      <td><strong>6. CxC / CxP (PPD)</strong></td>
      <td>
        Facturas <code>PPD</code> descontando <strong>Pagos&nbsp;2.0</strong> (con USD exacto), antigüedad interactiva (<code>0–30</code>, <code>31–60</code>, <code>61–90</code>, <code>+90</code>), copia de UUID y <strong>Estados de Cuenta por cliente o proveedor</strong> (vista y exportación).
      </td>
    </tr>
    <tr>
      <td><strong>7. Nómina / IMSS / ISN</strong></td>
      <td>
        Amarra CFDIs de <strong>Nómina&nbsp;1.2</strong> contra libros y Día&nbsp;17, edita la <strong>Base Gravable ISN&nbsp;($)</strong> (con <em>Usar nómina</em> y los 32 estados), revisa la vista previa y emite la póliza de provisión SUA&nbsp;+&nbsp;ISN.
      </td>
    </tr>
    <tr>
      <td><strong>8. Inventario / Costo</strong></td>
      <td>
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
<div id="cap-8" class="chapter-header">
  <div class="chapter-kicker">Capítulo 8</div>
  <h1 class="chapter-title">Estados NIF, Auxiliares, Anexo 24, Anual y 605 (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>6</kbd></span>)</h1>
</div>

<p>
  <strong>Estados Financieros</strong> reúne 8 pestañas para emitir los 4 estados financieros NIF, auxiliares y diario general, los 5 XML oficiales de Contabilidad Electrónica Anexo&nbsp;24 v1.3, la Declaración Anual y el Dossier ejecutivo de entrega.
</p>

<h2>8.1 Reportes Financieros NIF, Vista 12 Columnas y Auxiliares / Diario General</h2>
<div class="card-grid-2">
  <div class="info-card">
    <div class="info-card-title">Balanza y Balance General (NIF&nbsp;B-6)</div>
    <p><em>Balanza de Comprobación</em> con sumas iguales, filtro por nivel y clic al Libro Mayor. <em>Balance General</em> clasificado (incluyendo depreciaciones con signo natural) validando <code>Activo = Pasivo + Capital</code>.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Estado de Resultados (NIF&nbsp;B-3 · 7 y 12&nbsp;Col.)</div>
    <p>Vista estándar de <strong>7 columnas</strong> con análisis vertical (%) sobre ventas y vista <strong>Comparativo Mensual de 12 Columnas</strong> (Enero–Diciembre) exportable a Excel/CSV.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Auxiliares y Diario General</div>
    <p>Pestaña para consultar, imprimir o exportar movimientos por <strong>rango de cuentas</strong> y el <strong>Libro Diario General</strong> del periodo, con filtro por cuenta e historial completo de pólizas.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Flujos (B-2), Capital (B-4) y Segmentos</div>
    <p><em>Estado de Flujos de Efectivo (NIF&nbsp;B-2)</em>, <em>Cambios en el Capital Contable (NIF&nbsp;B-4)</em> y <em>Comparativo Interanual</em>. Filtra reportes por <strong>Segmento de Negocio</strong> (sucursal o proyecto).</p>
  </div>
</div>

<h2>8.2 Contabilidad Electrónica SAT: Los 5 XML Anexo&nbsp;24 v1.3 y Validador XSD</h2>
<table class="table-compact">
  <thead>
    <tr>
      <th style="width: 22%;">Archivo Oficial</th>
      <th style="width: 12%;">Clave</th>
      <th>Contenido y Uso ante el SAT (Regla 2.8.1.5 RMF)</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>Catálogo de Cuentas</strong></td>
      <td><code>CT.xml</code></td>
      <td>Cuentas contables mapeadas a Código Agrupador SAT, nivel y naturaleza (envío inicial o al modificar).</td>
    </tr>
    <tr>
      <td><strong>Balanza de Comprobación</strong></td>
      <td><code>BN</code> / <code>BC</code></td>
      <td>Normal o Complementaria mensual y de cierre (<strong>Mes&nbsp;13</strong>). Disponible en paquete <strong>ZIP Mensual (<code>CT</code>&nbsp;+&nbsp;<code>BN</code>)</strong>.</td>
    </tr>
    <tr>
      <td><strong>Pólizas del Periodo</strong></td>
      <td><code>PL.xml</code></td>
      <td>Detalle de pólizas con <code>CompNal</code>, <code>CompExt</code> y métodos de pago para devoluciones o auditorías.</td>
    </tr>
    <tr>
      <td><strong>Auxiliar de Folios</strong></td>
      <td><code>XF.xml</code></td>
      <td>Relación de UUID fiscales vinculados por póliza para actos de fiscalización, devolución o compensación.</td>
    </tr>
    <tr>
      <td><strong>Auxiliar de Cuentas</strong></td>
      <td><code>XC.xml</code></td>
      <td>Movimientos y saldos por cuenta y subcuenta ante requerimientos de la autoridad.</td>
    </tr>
  </tbody>
</table>
<div class="callout callout-emerald">
  <div class="callout-title">Pre-validador XSD SAT&nbsp;1.3 en Pantalla y Descarga .ZIP Oficial</div>
  Antes de descargar, LibrePaq ejecuta el <strong>pre-validador estructural XSD&nbsp;v1.3 en vivo</strong> marcando errores o advertencias fiscales (como agrupadores faltantes o folios de requerimiento de ejemplo en <code>PL</code>, <code>XF</code> o <code>XC</code>). Descarga cada archivo en <code>.zip</code> individual o baja juntos Catálogo y Balanza con <strong>ZIP Mensual (<code>CT</code>&nbsp;+&nbsp;<code>BN</code>)</strong>.
</div>

<h2>8.3 Dossier de Cierre y Entregables Ejecutivos (Membrete y Firmas)</h2>
<div class="card-grid-3" style="margin-bottom: 0;">
  <div class="info-card">
    <div class="info-card-title">Libro Excel (.xlsx)</div>
    <p>Multi-hoja con Portada y Razones Financieras, Balanza, Estado de Resultados, Balance General, Antigüedad NIF y Cédula Día&nbsp;17.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Carpeta de Cierre (.zip)</div>
    <p>Empaqueta en 1 clic los CSVs contables y fiscales del periodo junto con los XML oficiales de Anexo&nbsp;24 (<code>CT</code> y <code>BN</code>).</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Centro de Impresión / PDF</div>
    <p>Personaliza logotipo del despacho, notas del contador y firmas con Cédula Profesional (avisa si siguen activas firmas de ejemplo).</p>
  </div>
</div>

<!-- ==================== CAPÍTULO 8 (CONT.) ==================== -->
<div class="page-break"></div>
<div class="chapter-header">
  <div class="chapter-kicker">Capítulo 8 (Continuación)</div>
  <h1 class="chapter-title">Declaración Anual, Cierre P13 y Régimen 605</h1>
</div>

<h2>8.4 Pestaña Declaración Anual (PM General, Personas Físicas y RESICO)</h2>
<p>
  Excluye automáticamente la Póliza de Cierre Anual (Periodo&nbsp;13) para preservar íntegros los ingresos y costos del ejercicio. Captura índices INPC, PTU pagada, no deducibles manuales, capital y dividendos —con alerta de <em>cambios sin guardar</em> y exportación <strong>Anual&nbsp;(.CSV) / Excel</strong>— para determinar:
</p>
<ul style="font-size: 8.5pt; line-height: 1.42; margin: 3px 0 8px 0;">
  <li><strong>Ajuste Anual por Inflación (solo PM Régimen General):</strong> promedio anual de créditos vs. deudas aplicando el factor INPC, clasificado como <em>Ingreso Acumulable</em>, <em>Deducción Autorizada</em> o <em>Sin Efecto</em> (exento en RESICO / PF).</li>
  <li><strong>Conciliación Contable-Fiscal, Pérdidas y PTU&nbsp;10%:</strong> integra no deducibles (<code>801</code>), deducción fiscal de activos y <strong>amortización de pérdidas fiscales actualizadas con INPC</strong>.</li>
  <li><strong>Determinación ISR Sincronizada con Día&nbsp;17:</strong> calcula <code>ISR&nbsp;Causado</code> − <code>Pagos&nbsp;Provisionales</code> − <code>ISR&nbsp;Retenido</code> reflejando los enteros registrados en la Cédula Día&nbsp;17.</li>
  <li><strong>Nuevo Coeficiente de Utilidad, CUCA y CUFIN:</strong> determina el C.U. del siguiente ejercicio y actualiza los saldos de <strong>CUCA</strong> (Art.&nbsp;78&nbsp;LISR) y <strong>CUFIN</strong> (Art.&nbsp;77&nbsp;LISR).</li>
</ul>

<h2>8.5 Ruta Guiada de Cierre Anual (Periodo&nbsp;13 y Traspaso de Asamblea)</h2>
<ol class="step-list step-list-compact">
  <li>
    <div class="step-num">1</div>
    <div class="step-body"><strong>Concilia Diciembre (P12) y valida vigencia SAT &lt;24&nbsp;h:</strong> verifica 0 CFDIs pendientes, conciliación bancaria en todas las cuentas <code>102*</code>, Amarre 3-Vías en verde y revalidación SAT vigente en los últimos 24&nbsp;h.</div>
  </li>
  <li>
    <div class="step-num">2</div>
    <div class="step-body"><strong>Genera Póliza de Cierre Anual en Periodo&nbsp;13 y Balanza&nbsp;13:</strong> desde <em>Pólizas → Herramientas</em>, ejecuta <strong>Cierre Anual (Mes&nbsp;13)</strong> contra <code>305-01-001</code> (o <code>305-02-001</code> si es pérdida) y descarga tu Balanza de Cierre (<code>BN</code> Mes&nbsp;13).</div>
  </li>
  <li>
    <div class="step-num">3</div>
    <div class="step-body"><strong>Determina y guarda la Declaración Anual:</strong> en <em>Estados Financieros → Declaración Anual</em>, confirma INPC, PTU, CUCA/CUFIN y pérdidas fiscales (el cálculo excluye automáticamente la póliza de cierre P13 para mantener saldos de resultados).</div>
  </li>
  <li>
    <div class="step-num">4</div>
    <div class="step-body"><strong>Activa candado en P13 y aplica Traspaso Asamblea (P01):</strong> bloquea el Periodo&nbsp;13 y en Enero del siguiente ejercicio ejecuta <strong>Traspaso Asamblea (P01)</strong> para mover el resultado de <code>305-01-001</code> a <code>301-02-001</code> sin doble conteo.</div>
  </li>
</ol>

<h2>8.6 Modo Adaptativo para Personas Físicas — Sueldos y Salarios (Régimen&nbsp;605)</h2>
<p>
  Al registrar un RFC con <strong>Régimen&nbsp;605</strong>, LibrePaq oculta pólizas y catálogos complejos para mostrar <strong>4 vistas enfocadas</strong> (puedes alternar a <em>ERP Completo</em> desde <em>Mi Perfil y e.firma</em> cuando lo requieras):
</p>
<table class="table-compact">
  <thead>
    <tr>
      <th style="width: 11%;">Atajo</th>
      <th style="width: 27%;">Vista Real en el Menú</th>
      <th>Qué consultas o administras</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>1</kbd></span></td>
      <td><strong>Mi Resumen Fiscal</strong></td>
      <td>Resumen de nómina, deducciones personales, alertas de obligatoriedad y saldo estimado.</td>
    </tr>
    <tr>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>2</kbd></span></td>
      <td><strong>Mis Comprobantes SAT</strong></td>
      <td>Descarga SAT etiquetada como <em>Recibidos (Nómina y Deducciones)</em>, nóminas <code>CFDI&nbsp;N</code> por patrón y facturas <code>D01–D10</code>.</td>
    </tr>
    <tr>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>3</kbd></span></td>
      <td><strong>Declaración Anual</strong></td>
      <td>Topes <strong>Art.&nbsp;151&nbsp;LISR / UMA</strong>, intereses hipotecarios (<code>D05</code>) y bancarios, cálculo <strong>Art.&nbsp;152&nbsp;LISR</strong> y papel de trabajo <code>.xlsx</code>.</td>
    </tr>
    <tr>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>4</kbd></span></td>
      <td><strong>Mi Perfil y e.firma</strong></td>
      <td>Datos fiscales, carga/programación de e.firma y botón para cambiar entre Modo&nbsp;605 y ERP Completo.</td>
    </tr>
  </tbody>
</table>
<div class="callout callout-emerald" style="margin-bottom: 0;">
  <div class="callout-title">Alerta Automática de Obligatoriedad y Saldo Estimado</div>
  Identifica automáticamente si existe obligación de presentar Declaración Anual (<strong>2 o más patrones simultáneos</strong> o ingresos mayores a <code>$400,000</code>) y estima <strong>Saldo a Favor</strong> o <strong>ISR a Cargo</strong> con exportación lista en <code>.xlsx</code> antes de presentar en el portal del SAT.
</div>

<!-- ==================== CAPÍTULO 9 ==================== -->
<div class="page-break"></div>
<div id="cap-9" class="chapter-header">
  <div class="chapter-kicker">Capítulo 9</div>
  <h1 class="chapter-title">Monitor Despacho (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>8</kbd></span>), Configuración (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>7</kbd></span>) y Equipo</h1>
</div>

<h2>9.1 Monitor Despacho (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>8</kbd></span>): Tablero Semáforo Multi-Cliente</h2>
<div class="callout callout-blue">
  <div class="callout-title">Control Centralizado de Todos tus RFCs en Una Sola Pantalla</div>
  El módulo <strong>Monitor Despacho</strong> consolida en vivo el estado de cada empresa con semáforo operativo (<strong>Al día</strong>, <strong>Pendientes</strong> o <strong>Críticas</strong>): avance de cierre mensual, CFDIs del mes y por contabilizar, conteo de <strong>alertas EFOS 69-B</strong>, conciliación bancaria, impuestos <strong>Día&nbsp;17</strong> (ISR, IVA y Retenciones) y <strong>vigencia de e.firma</strong> (<em>Vigente</em>, <em>Por vencer</em>, <em>Vencida</em> o <em>Sin FIEL</em>). Filtra por color y haz clic para saltar en 1 clic a la Bóveda ADD, Día&nbsp;17 o e.firma de esa empresa.
</div>

<h2>9.2 Las 7 Pestañas de Configuración y Empresa (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>7</kbd></span>)</h2>
<table class="table-compact">
  <thead>
    <tr>
      <th style="width: 24%;">Pestaña</th>
      <th>Qué configurar aquí</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>1. Directorio</strong></td>
      <td>Consulta todas las empresas del despacho, cambia la empresa activa y da de alta nuevos RFCs con el asistente de 5 pasos.</td>
    </tr>
    <tr>
      <td><strong>2. Empresa y Reglas</strong></td>
      <td>Edita datos CSF, activa/retira el <strong>Candado de Periodo</strong>, administra <strong>Reglas Contables por RFC / ClaveProdServ y No Deducibles (801)</strong> y da de alta <strong>Segmentos de Negocio</strong> (sucursales, proyectos o unidades).</td>
    </tr>
    <tr>
      <td><strong>3. e.Firma / SAT</strong></td>
      <td>Carga o renueva <code>.cer</code>, <code>.key</code> y contraseña cifrada, revisa vigencia e historial SAT y activa la <strong>Descarga Automática SAT</strong> (<em>Semanal + Cierre de mes</em>, <em>Quincenal</em> o <em>Diaria</em>) con avisos por correo.</td>
    </tr>
    <tr>
      <td><strong>4. Cédula Día 17</strong></td>
      <td>Configura Coeficiente de Utilidad, Tipo de Cambio DOF, pérdidas fiscales por amortizar, pagos provisionales y saldo a favor de IVA previo.</td>
    </tr>
    <tr>
      <td><strong>5. Respaldos</strong></td>
      <td>Descarga o restaura el <strong>respaldo integral de la empresa</strong> (XML, impuestos, reglas, inventarios, activos y parámetros anuales), importa catálogos CSV y abre el <strong>Asistente de Migración CONTPAQi® (3 pasos)</strong>.</td>
    </tr>
    <tr>
      <td><strong>6. Atajos F1</strong></td>
      <td>Consulta interactiva de todos los atajos de teclado de la plataforma.</td>
    </tr>
    <tr>
      <td><strong>7. Equipo y Bitácora</strong></td>
      <td>Autoriza colaboradores o clientes por rol, delimita acceso por RFC y consulta la <strong>Bitácora de Auditoría</strong> en español contable.</td>
    </tr>
  </tbody>
</table>

<h2>9.3 Equipo del Despacho, Permisos por Empresa y Bitácora</h2>
<div class="card-grid-2" style="margin-bottom: 0;">
  <div class="info-card">
    <div class="info-card-title">Permisos por Rol e Invitación Directa</div>
    <p>Autoriza por correo uno de 4 roles: <strong>Socio</strong>, <strong>Contador</strong>, <strong>Auxiliar</strong> (pólizas <em>Aprobada</em> protegidas) o <strong>Cliente (Solo lectura)</strong>. Usa <strong>Copiar enlace e instrucciones</strong> para compartir el acceso; se activa al iniciar sesión en <code>librepaq.com</code> con ese mismo correo.</p>
  </div>
  <div class="info-card">
    <div class="info-card-title">Acceso por Empresa y Bitácora en Español</div>
    <p>Delimita qué empresas (<code>RFC&nbsp;·&nbsp;Razón&nbsp;Social</code>) puede ver cada integrante. En la <strong>Bitácora de Auditoría</strong> consulta quién creó pólizas, reclasificó cuentas, contabilizó CFDIs o cerró periodos, con filtro instantáneo y hora oficial CDMX.</p>
  </div>
</div>

<!-- ==================== CAPÍTULO 10 ==================== -->
<div class="page-break"></div>
<div id="cap-10" class="chapter-header">
  <div class="chapter-kicker">Capítulo 10</div>
  <h1 class="chapter-title">Referencia Rápida de Atajos y Lista de Verificación Operativa</h1>
</div>

<h2>10.1 Tabla Maestra de Atajos de Teclado</h2>
<table class="table-compact">
  <thead>
    <tr>
      <th style="width: 13%;">Contexto</th>
      <th style="width: 33%;">Atajo</th>
      <th>Acción</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><span class="badge badge-slate">Global</span></td>
      <td><span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>K</kbd></span></td>
      <td>Abrir Buscador Rápido Universal.</td>
    </tr>
    <tr>
      <td><span class="badge badge-slate">Global</span></td>
      <td><span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>E</kbd></span></td>
      <td>Cambiar de empresa fiscal (Selector de Empresas Multi-RFC).</td>
    </tr>
    <tr>
      <td><span class="badge badge-slate">Global</span></td>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>1</kbd> – <kbd>Alt</kbd>+<kbd>8</kbd></span></td>
      <td>Saltar directamente a cada uno de los 8 módulos principales (incluido Monitor Despacho).</td>
    </tr>
    <tr>
      <td><span class="badge badge-slate">Global</span></td>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>[</kbd></span> / <span class="kbd-combo"><kbd>Alt</kbd>+<kbd>]</kbd></span></td>
      <td>Retroceder o avanzar periodo contable (hasta Periodo&nbsp;13 de Cierre Anual).</td>
    </tr>
    <tr>
      <td><span class="badge badge-slate">Global</span></td>
      <td><span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>B</kbd></span> / <kbd>F1</kbd> / <kbd>?</kbd> / <kbd>Esc</kbd></td>
      <td>Colapsar barra lateral / Abrir guía de atajos (<kbd>?</kbd> fuera de campos de texto) / Cerrar ventana activa.</td>
    </tr>
    <tr>
      <td><span class="badge badge-blue">ADD CFDI</span></td>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>U</kbd></span> / <span class="kbd-combo"><kbd>Alt</kbd>+<kbd>S</kbd></span> / <kbd>/</kbd></td>
      <td>Cargar XML/ZIP / Extranjero o Sin CFDI / Buscar (<kbd>Espacio</kbd> selecciona fila, <kbd>Enter</kbd> abre visor).</td>
    </tr>
    <tr>
      <td><span class="badge badge-emerald">Pólizas</span></td>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>N</kbd></span> / <kbd>Insert</kbd> / <span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>D</kbd></span></td>
      <td>Nueva póliza o agregar renglón en editor / Duplicar póliza seleccionada.</td>
    </tr>
    <tr>
      <td><span class="badge badge-emerald">Pólizas</span></td>
      <td><kbd>F2</kbd> / <kbd>F4</kbd> / <kbd>=</kbd> / <kbd>"</kbd></td>
      <td>Buscar cuenta / Desglosar IVA 16% / Auto-cuadrar / Copiar renglón superior.</td>
    </tr>
    <tr>
      <td><span class="badge badge-emerald">Pólizas</span></td>
      <td><span class="kbd-combo"><kbd>Alt</kbd>+<kbd>1</kbd> – <kbd>3</kbd></span> / <span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>Enter</kbd></span> / <span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>S</kbd></span></td>
      <td>Asiento Tipo en nueva póliza (Gasto, Venta, Provisión) / Guardar póliza cuadrada.</td>
    </tr>
    <tr>
      <td><span class="badge badge-amber">Catálogo</span></td>
      <td><kbd>F3</kbd> / <kbd>Insert</kbd> / <span class="kbd-combo"><kbd>Ctrl</kbd>+<kbd>D</kbd></span> / <span class="kbd-combo"><kbd>+</kbd> / <kbd>-</kbd></span></td>
      <td>Buscar / + Cuenta / Subcuenta inmediata / Expandir o contraer árbol (<kbd>F2</kbd> editar, <kbd>Espacio</kbd> Mayor).</td>
    </tr>
  </tbody>
</table>

<h2>10.2 Lista de Verificación de Arranque (Tus Primeros 15 Minutos)</h2>
<ul class="checklist">
  <li><span class="chk-box"></span><span><strong>Crea tu cuenta</strong> en <code>librepaq.com</code> (con Google o correo/contraseña) y verifica tu acceso.</span></li>
  <li><span class="chk-box"></span><span><strong>Registra tu primera empresa</strong> con el Asistente de 5 Pasos (CSF PDF o XML CFDI&nbsp;4.0) o usa la <em>Migración CONTPAQi® (3 pasos)</em>.</span></li>
  <li><span class="chk-box"></span><span><strong>Sube tu e.firma y activa Descarga Automática SAT</strong> en <em>3. e.Firma / SAT</em> (con aviso por correo); invita a tu equipo o clientes en <em>7. Equipo y Bitácora</em>.</span></li>
  <li><span class="chk-box"></span><span><strong>Descarga Emitidos + Recibidos del SAT</strong>, ejecuta <em>Validar SAT en Lote</em>, revisa reglas/segmentos en <em>2. Empresa y Reglas</em> y contabiliza.</span></li>
</ul>

<h2>10.3 Lista de Verificación de Cierre Contable y Fiscal Mensual</h2>
<ul class="checklist">
  <li><span class="chk-box"></span><span><strong>Bóveda ADD, Metadata y 69-B:</strong> evidencia SAT reciente (&lt;24&nbsp;h), cero canceladas con póliza viva, sin alertas 69-B y 0 CFDIs pendientes.</span></li>
  <li><span class="chk-box"></span><span><strong>Bancos (102*), CxC/CxP y Nómina:</strong> conciliación CSV/PDF IA (1:1, Varios a 1 o N:M) en todas las cuentas, cartera PPD y Nómina&nbsp;1.2 + SUA/ISN.</span></li>
  <li><span class="chk-box"></span><span><strong>Amarre 3-Vías y Guía DyP Día&nbsp;17:</strong> valida el cruce <span class="nowrap"><em>ADD&nbsp;↔&nbsp;Libros&nbsp;↔&nbsp;DIOT</em></span>, calcula ISR/IVA/prorrateo y copia casillas con la <em>Guía DyP</em>.</span></li>
  <li><span class="chk-box"></span><span><strong>DIOT 54 Campos, NIF y Anexo&nbsp;24:</strong> archivo <code>.txt</code> DIOT&nbsp;2025/2026, 4 Estados NIF + Auxiliares y paquete <strong>ZIP Mensual (<code>CT</code>&nbsp;+&nbsp;<code>BN</code>)</strong> pre-validado con XSD.</span></li>
  <li><span class="chk-box"></span><span><strong>Dossier, Candado y Monitor (<span class="kbd-combo"><kbd>Alt</kbd>+<kbd>8</kbd></span>):</strong> exporta Excel/ZIP con firmas reales, guarda respaldo integral, activa <strong>Candado de Periodo</strong> y supervisa en <em>Monitor Despacho</em>.</span></li>
</ul>

<div class="callout callout-emerald" style="margin-bottom: 0;">
  <div class="callout-title">Soporte Técnico y Ayuda en Línea</div>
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
