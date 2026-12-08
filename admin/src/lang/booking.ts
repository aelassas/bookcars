import LocalizedStrings from 'localized-strings'
import * as langHelper from '@/utils/langHelper'

const strings = new LocalizedStrings({
  fr: {
    INCOMPLETE_BOOKING: 'Des données associées à cette réservation sont manquantes. La réservation est en lecture seule.',
    TOTAL: 'Total :',
    DELETE_BOOKING: 'Êtes-vous sûr de vouloir supprimer cette réservation ?',
  },
  en: {
    INCOMPLETE_BOOKING: 'Related records are missing. This booking is read-only.',
    TOTAL: 'Total:',
    DELETE_BOOKING: 'Are you sure you want to delete this booking?',
  },
  es: {
    INCOMPLETE_BOOKING: 'Faltan datos relacionados. Esta reserva es de solo lectura.',
    TOTAL: 'Total:',
    DELETE_BOOKING: '¿Estás seguro de que quieres eliminar esta reserva?',
  },
  de: {
    INCOMPLETE_BOOKING: 'Zugehörige Datensätze fehlen. Diese Buchung ist schreibgeschützt.',
    TOTAL: 'Gesamt:',
    DELETE_BOOKING: 'Sind Sie sicher, dass Sie diese Buchung löschen möchten?',
  },
  pt: {
    INCOMPLETE_BOOKING: 'Faltam registos associados. Esta reserva é apenas de leitura.',
    TOTAL: 'Total:',
    DELETE_BOOKING: 'Tem a certeza de que pretende eliminar esta reserva?',
  },
  it: {
    INCOMPLETE_BOOKING: 'Mancano alcuni dati collegati. Questa prenotazione è di sola lettura.',
    TOTAL: 'Totale:',
    DELETE_BOOKING: 'Eliminare questa prenotazione?',
  },
  zh: {
    INCOMPLETE_BOOKING: '缺少关联记录。此预订为只读。',
    TOTAL: '总计：',
    DELETE_BOOKING: '您确定要删除此预订吗？',
  },
  ja: {
    INCOMPLETE_BOOKING: '関連する記録がありません。この予約は閲覧専用です。',
    TOTAL: '合計：',
    DELETE_BOOKING: 'この予約を削除してもよろしいですか？',
  },
})

langHelper.setLanguage(strings)
export { strings }
