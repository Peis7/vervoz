// Test text for the translation speed test (TRANSLATION.md build step 1): sentences as they could come out of live
// recognition at a community meeting. Some carry typical recognition mistakes: `meant` gives the words the speaker
// said, and `note` names a mistake across the whole sentence.
// This is fixed test text, not captions.
export type SentenceNote = 'noPunctuation' | 'noAccents';

export interface TestSentence {
  text: string;
  /** For a sentence with a recognition mistake: the words the speaker actually said. */
  meant?: string;
  note?: SentenceNote;
}

export const SPANISH_SENTENCES: readonly TestSentence[] = [
  { text: 'Buenos días a todos y gracias por venir esta mañana.' },
  { text: 'Antes de empezar, les pido que pongan sus teléfonos en silencio.' },
  { text: 'Hoy vamos a hablar de cómo organizar la feria del barrio para el próximo mes.' },
  { text: 'El año pasado vinieron más de trescientas personas y nos quedamos sin sillas a media tarde.' },
  {
    text:
      'Si alguien tiene experiencia con permisos o conoce a alguien en la oficina de eventos, por favor acérquese al ' +
      'final de la reunión, porque tenemos que entregar los papeles antes del quince de febrero y todavía nos faltan ' +
      'dos firmas.',
  },
  { text: '¿Alguien tiene alguna pregunta hasta aquí?' },
  { text: 'Sí, yo quería saber si va a haber comida para los niños.' },
  { text: 'Haber, déjenme ver la lista.', meant: 'A ver' },
  { text: 'Ahí tres puestos de comida confirmados y estamos esperando la respuesta de otro.', meant: 'Hay tres' },
  { text: 'Mi hermano Jorge trajo quince cajas de fruta para vender a precio de costo.' },
  { text: 'La señora Martínez ya a hecho las invitaciones y las va a repartir el sábado.', meant: 'ya ha hecho' },
  {
    text:
      'eh bueno lo que yo digo es que si el tiempo está feo tenemos que tener un plan b porque la última vez llovió ' +
      'toda la tarde y la gente se fue temprano',
    note: 'noPunctuation',
  },
  { text: 'Sin en bargo, el presupuesto no alcanza para todo lo que queremos hacer.', meant: 'Sin embargo' },
  { text: 'Necesitamos, necesitamos por lo menos diez voluntarios para el domingo por la mañana.' },
  { text: 'La reunion de la proxima semana sera en el salon de la iglesia a las siete.', note: 'noAccents' },
  { text: 'Gracias a Lucía por traer el proyector y a Pedro por prestarnos los parlantes.' },
  {
    text:
      'La entrada cuesta dos mil quinientos pesos, pero los menores de doce años y las personas mayores de sesenta y ' +
      'cinco entran gratis, y eso ya lo aprobó la junta directiva en la reunión de diciembre.',
  },
  { text: 'Los que quieran ayudar con la limpieza se pueden anotar con Rosa en la mesa de la entrada.' },
  { text: 'Hay café caliente al fondo, sírvanse con confianza.' },
  { text: 'Bueno, eso es todo por hoy, nos vemos el próximo jueves y cuídense mucho.' },
];
