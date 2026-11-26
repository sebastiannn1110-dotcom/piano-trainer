import type { Score } from '@/features/score/domain';
import type { Notation, WrittenNote } from '@/features/transcription/domain/types';
/** Adapts the existing parsed score to the output-only example synthesizer. */
export function scoreToPreview(score: Score): Notation {
  let offset = 0;
  const notes: WrittenNote[] = [];
  const openTies = new Map<string, WrittenNote>();
  for (const measure of score.measures) {
    for (const note of measure.events) {
      if (note.kind !== 'note') continue;
      const staff = score.staves.find(staff => staff.id === note.staffId);
      const hand = note.assignedHand ?? (staff?.hand.value === 'left' ? 'left' : 'right');
      const tieKey = `${note.partId}:${note.staffId}:${note.voice}:${note.midiNumber}:${hand}`;
      const previous = note.tie.stop ? openTies.get(tieKey) : undefined;
      if (previous && Math.abs(previous.onset + previous.duration - (offset + note.onsetBeats)) < .001) {
        previous.duration += note.durationBeats;
        if (!note.tie.start) openTies.delete(tieKey);
        continue;
      }
      const written: WrittenNote = {id: note.id, sourceIds:[note.id], midi:note.midiNumber, onset:offset + note.onsetBeats, duration:note.durationBeats,velocity:84,hand,suggestedHand:hand,handSource:'user',staff:hand === 'left' ? 2 : 1,voice:note.voice,sourceTrack:note.partId};
      notes.push(written);
      if (note.tie.start) openTies.set(tieKey, written); else openTies.delete(tieKey);
    }
    offset += measure.durationBeats;
  }
  return {bpm:score.tempo?.bpm ?? 72,beats:score.timeSignature?.beats ?? 4,beatType:score.timeSignature?.beatType === 8 ? 8 : 4,grid:.5,musicalStart:0,pickupBeats:score.measures[0]?.implicit ? score.measures[0].durationBeats : 0,lengthBeats:offset,notes};
}
