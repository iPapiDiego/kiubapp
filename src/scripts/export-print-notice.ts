/** Separación entre el aviso de exportar y la barra de selección (px). */
export const EXPORT_NOTICE_GAP_PX = 8;
/** Margen inferior mínimo cuando no hay barra de selección visible. */
export const EXPORT_NOTICE_FALLBACK_BOTTOM_PX = 16;
/** Margen lateral mínimo para que el aviso no toque el borde de la ventana. */
export const EXPORT_NOTICE_SIDE_MARGIN_PX = 16;

/**
 * Distancia desde el borde inferior de la ventana a la base del aviso para que
 * quede justo encima de la barra de selección sin taparla. Si el cálculo deja
 * el aviso por debajo del margen seguro (barra fuera de pantalla o sin barra),
 * devuelve el margen inferior de respaldo.
 */
export function exportNoticeBottom(
  barTop: number,
  viewportHeight: number,
  gap: number = EXPORT_NOTICE_GAP_PX,
): number {
  const safeGap = Number.isFinite(gap) ? Math.max(0, gap) : EXPORT_NOTICE_GAP_PX;
  if (!Number.isFinite(barTop) || !Number.isFinite(viewportHeight)) {
    return EXPORT_NOTICE_FALLBACK_BOTTOM_PX;
  }
  return Math.max(
    EXPORT_NOTICE_FALLBACK_BOTTOM_PX,
    Math.round(viewportHeight - barTop + safeGap),
  );
}

/**
 * Centro horizontal del aviso: sobre la barra de selección si se conoce su
 * centro, siempre dentro de la ventana sin tocar los bordes.
 */
export function exportNoticeCenter(
  barCenter: number | null,
  viewportWidth: number,
  noticeWidth: number,
  margin: number = EXPORT_NOTICE_SIDE_MARGIN_PX,
): number {
  const half = Number.isFinite(noticeWidth) ? Math.max(0, noticeWidth) / 2 : 0;
  const safeMargin = Number.isFinite(margin) ? Math.max(0, margin) : EXPORT_NOTICE_SIDE_MARGIN_PX;
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return Number.isFinite(barCenter) ? (barCenter as number) : 0;
  }
  const min = Math.min(viewportWidth / 2, safeMargin + half);
  const max = Math.max(viewportWidth / 2, viewportWidth - safeMargin - half);
  const target = barCenter !== null && Number.isFinite(barCenter) ? barCenter : viewportWidth / 2;
  return Math.round(Math.min(max, Math.max(min, target)));
}
