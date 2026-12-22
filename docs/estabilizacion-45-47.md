# Estabilización de LibrePaq · Cierre, comprobantes y expediente

**Alcance del ensayo** · Cambios locales y pruebas con empresas ficticias en PostgreSQL, PostgREST, GoTrue y SQLite. Se usó una referencia reciente de estructura y permisos de Supabase en modo de solo lectura. No se cambió el servicio real. Los números 45 a 47 indican la secuencia de trabajo y no acreditan instalación en producción.

## Qué cambió

| Tema | Error reproducido | Corrección y evidencia |
|---|---|---|
| Cierre anual, 45 | Se podía aceptar una póliza con cargos y abonos iguales aunque sus cuentas o importes ya no coincidieran con la balanza | El servidor calcula de nuevo las partidas del ejercicio y compara las cuentas e importes, incluyendo repeticiones. Se probaron utilidad, pérdida, resultado cero, diciembre bloqueado, ajustes de periodo 13, movimientos previos, rechazo de una balanza obsoleta y reintentos por ambas interfaces |
| Vínculo con CFDI, 46 | En laboratorio, seleccionar un documento y enviar un UUID de otro cambió la deducibilidad de ambos de 90 % a 35 % | Cuando hay identificadores explícitos se contrastan los documentos bloqueados con la cabecera, las partidas y la lista. La discrepancia revierte la operación. Se conservan los registros manuales sin identificador y los documentos históricos |
| Expediente fiscal, 47 | Ser propietario de la empresa daba acceso al expediente aunque no hubiese alta como personal | Acceso condicionado a una membresía única y activa con el mismo usuario y alcance efectivo de empresa. Consultas, descarga y carga requieren al menos auxiliar. Aprobación requiere contador o socio efectivo. Rige en la API y en el servidor SQLite. La proyección de totales sin PDF conserva su propio permiso |

La migración 45 reutiliza el criterio del motor actual, incluido el recurso a una cuenta de capital cuando falta la cuenta específica de resultado. Conviene que el contador confirme la asignación del catálogo antes de un cierre real. Se excluyen reglas fiscales nuevas, reclasificaciones históricas y el cálculo de una nueva valuación en dólares.

## Pruebas reproducibles

La rama integrada incluye las migraciones de ambas líneas de trabajo. Ejecutar desde la raíz con Docker local y datos ficticios.

```powershell
node scripts/ci/erp-install.mjs
node scripts/ci/librecarga-sql.mjs
node scripts/ci/erp-api-local.mjs
node scripts/ci/erp-cierre-volumen.mjs
```

- Se probaron instalación limpia, actualización y recuperación. El catálogo incluye los controles de acceso y las firmas de las funciones.
- El ensayo de API comprueba 19 perfiles y seis cierres concurrentes por dos rutas con un solo folio. Una balanza que ha cambiado requiere volver a preparar el cierre.
- El [control suplementario](conciliacion-compatibilidad.md) reconoce 34 entradas de catálogo específicas. Una diferencia adicional detiene el control. La recuperación conserva las nueve funciones privadas en la réplica que las incluye.

## Integración posterior

- **Expediente**. En despachos sin registro de titular, el paso 48 requiere [acreditación independiente](expediente-fiscal-iva.md) en el mismo despacho y una membresía activa. La invitación y el rol de propietario no acreditan al personal.
- **Cierre**. El paso 49 conserva las partidas si coinciden exactamente y mantiene la bitácora. Consultar [mediciones y límites](cierre-volumen.md). Los cambios simultáneos de candados de periodo siguen sujetos a espera.
- **Historial**. Los pasos 27 a 49 forman una unidad de publicación. En una actualización, cotejar las huellas anteriores y posteriores y rechazar escrituras en tablas de negocio. Conservar el historial previo. Evitar publicar estados intermedios entre los pasos 38 y 41.
- **Saldos y declaraciones**. Las pruebas del software no sustituyen la conciliación de bancos, pólizas, CFDI y declaraciones de cada empresa.
