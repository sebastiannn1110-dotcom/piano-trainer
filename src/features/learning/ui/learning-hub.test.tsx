import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDatabase } from "@/core/storage/database";
import { downloadBlob } from "@/features/transcription/infrastructure/library";
import { LEARNING_SONGS } from "../domain/learning-songs";
import { EMPTY_LEARNING_STATE, PERSONAL_TARGET_ID, exportLearningBackup, restoreLearningBackup, listImportedScores, readLearningState, toggleLearningFavorite, saveSessionMinutes, type ImportedScore, type LearningCheckpoint } from "../application/learning-storage";
import { LearningHub } from "./learning-hub";

vi.mock("../application/learning-storage", async importOriginal => {
  const original = await importOriginal<typeof import("../application/learning-storage")>();
  return { ...original, readLearningState: vi.fn(), listImportedScores: vi.fn(), toggleLearningFavorite: vi.fn(), saveSessionMinutes: vi.fn(), exportLearningBackup: vi.fn(), restoreLearningBackup: vi.fn() };
});
vi.mock("@/features/transcription/infrastructure/library", async importOriginal => {
  const original = await importOriginal<typeof import("@/features/transcription/infrastructure/library")>();
  return { ...original, downloadBlob: vi.fn() };
});
vi.mock("@/core/storage/database", async importOriginal => {
  const original = await importOriginal<typeof import("@/core/storage/database")>();
  return { ...original, getDatabase: vi.fn() };
});
beforeEach(() => {
  vi.mocked(readLearningState).mockResolvedValue(EMPTY_LEARNING_STATE);
  vi.mocked(listImportedScores).mockResolvedValue([]);
  vi.mocked(toggleLearningFavorite).mockResolvedValue(true);
  vi.mocked(exportLearningBackup).mockResolvedValue(new Blob(["backup"]));
  vi.mocked(restoreLearningBackup).mockResolvedValue({ added: 1, preserved: 2 });
  vi.mocked(getDatabase).mockReturnValue({ songs: { toArray: async () => [] } } as unknown as ReturnType<typeof getDatabase>);
});

describe("LearningHub actual learning actions", () => {
  it("connects backup buttons to export and restoring the selected file", async () => {
    render(<LearningHub area="library" onOpen={vi.fn()} onImportTarget={vi.fn()} onOpenImported={vi.fn()} />);
    await waitFor(() => expect(screen.queryByText("Recuperando tu última práctica…")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Exportar mis partituras y progreso" }));
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledWith(expect.any(Blob), "piano-trainer-partituras-y-progreso.json"));
    const file = new File(["{}"], "progreso.json", { type: "application/json" });
    fireEvent.change(screen.getByLabelText("Seleccionar copia de partituras y progreso"), { target: { files: [file] } });
    await screen.findByText("Copia restaurada. Se han conservado tus partituras y avances actuales.");
    expect(restoreLearningBackup).toHaveBeenCalledWith(file);
  });

  it("reveals the legacy library before navigating from a personal-target match", async () => {
    vi.mocked(getDatabase).mockReturnValue({ songs: { toArray: async () => [{ title: "Mia & Sebastian", status: "pending" }] } } as unknown as ReturnType<typeof getDatabase>);
    const onFilterChange = vi.fn();
    render(<LearningHub area="library" onOpen={vi.fn()} onImportTarget={vi.fn()} onOpenImported={vi.fn()} onFilterChange={onFilterChange} />);
    await within(screen.getByTestId("personal-target-card")).findByRole("button", { name: "Revisar en mis canciones" });
    fireEvent.click(screen.getByRole("button", { name: "Objetivos personales" }));
    expect(onFilterChange).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByRole("button", { name: "Revisar en mis canciones" }));
    expect(onFilterChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole("button", { name: "Mis canciones" })).toHaveAttribute("aria-pressed", "true");
  });

  it("offers the complete catalogue and opens a planned hand and fragment without inserting catalogue rows", async () => {
    const onOpen = vi.fn();
    render(<LearningHub area="learn" onOpen={onOpen} onImportTarget={vi.fn()} onOpenImported={vi.fn()} />);
    await waitFor(() => expect(screen.queryByText("Recuperando tu última práctica…")).not.toBeInTheDocument());
    expect(screen.getAllByTestId("learning-song-card")).toHaveLength(Math.min(20, LEARNING_SONGS.length));
    const first = screen.getAllByTestId("learning-song-card")[0]!;
    fireEvent.click(within(first).getByText("Plan y detalles de la pieza"));
    fireEvent.click(await within(first).findByRole("button", { name: "Responder con la izquierda" }));
    expect(onOpen).toHaveBeenCalledWith(LEARNING_SONGS[0]!.id, { hand: "left", startMeasure: 0, endMeasure: 1, speedPercent: 70, listen: false });
  });

  it("keeps the target pending and connects its import action to the existing importer", async () => {
    const onImportTarget = vi.fn();
    render(<LearningHub area="library" onOpen={vi.fn()} onImportTarget={onImportTarget} onOpenImported={vi.fn()} />);
    const target = await screen.findByTestId("personal-target-card");
    expect(target).toHaveTextContent("Pendiente de importar tu partitura");
    expect(within(target).queryByRole("button", { name: "Practicar" })).not.toBeInTheDocument();
    fireEvent.click(within(target).getByRole("button", { name: "Importar mi partitura" }));
    expect(onImportTarget).toHaveBeenCalledOnce();
  });

  it("does not offer unreviewed imported target notes as ready to practice", async () => {
    const target: ImportedScore = { id: PERSONAL_TARGET_ID, title: "Mia", xml: "<score-partwise/>", sourceName: "mia.musicxml", pendingReview: true, createdAt: 1, updatedAt: 2, noteCount: 20, measureCount: 4, durationSeconds: 12, versions: [] };
    vi.mocked(listImportedScores).mockResolvedValue([target]);
    const onOpenImported = vi.fn();
    render(<LearningHub area="library" onOpen={vi.fn()} onImportTarget={vi.fn()} onOpenImported={onOpenImported} />);
    const card = screen.getByTestId("personal-target-card");
    await within(card).findByRole("button", { name: "Revisar mi partitura" });
    expect(card).toHaveTextContent("Pendiente de revisar tu partitura");
    expect(within(card).queryByRole("button", { name: "Practicar" })).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Revisar mi partitura" }));
    expect(onOpenImported).toHaveBeenCalledWith(target);
  });

  it("labels fragment progress honestly and continues the last position instead of the best pass", async () => {
    const latest: LearningCheckpoint = { songId: LEARNING_SONGS[0]!.id, hand: "left", measure: 1, eventIndex: 3, tempo: 42, speedPercent: 70, completedEvents: 0, totalEvents: 4, accuracy: null, errors: 0, mode: "learning", runId: "new", completed: false, range: { startMeasure: 0, endMeasure: 1 }, at: 2 };
    const previous = { ...latest, completedEvents: 4, errors: 5, accuracy: .4, completed: true, runId: "old", at: 1 };
    vi.mocked(readLearningState).mockResolvedValue({ ...EMPTY_LEARNING_STATE, last: latest, checkpoints: { [latest.songId]: { left: latest } }, history: [previous] });
    const onOpen = vi.fn();
    render(<LearningHub area="learn" onOpen={onOpen} onImportTarget={vi.fn()} onOpenImported={vi.fn()} />);
    await screen.findByRole("button", { name: "Continuar donde iba" });
    const first = screen.getAllByTestId("learning-song-card")[0]!;
    expect(first).toHaveTextContent("Izquierda 100%Fragmento 1–2");
    expect(screen.getByRole("region", { name: "Historial de sesiones" })).toHaveTextContent("5 errores");
    expect(screen.queryByText(/Tienes dos pasadas completas/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continuar donde iba" }));
    expect(onOpen).toHaveBeenCalledWith(latest.songId, { hand: "left", speedPercent: 70, resume: true });
  });

  it("keeps an expanded plan open when favoriting a song", async () => {
    render(<LearningHub area="learn" onOpen={vi.fn()} onImportTarget={vi.fn()} onOpenImported={vi.fn()} />);
    await waitFor(() => expect(screen.queryByText("Recuperando tu última práctica…")).not.toBeInTheDocument());
    const first = screen.getAllByTestId("learning-song-card")[0]!;
    const details = first.querySelector("details")!;
    details.open = true;
    fireEvent.click(within(first).getByRole("button", { name: /Añadir a favoritas:/ }));
    await waitFor(() => expect(within(first).getByRole("button", { name: /Quitar de favoritas:/ })).toHaveAttribute("aria-pressed", "true"));
    expect(first.querySelector("details")).toBe(details);
    expect(details.open).toBe(true);
  });
  it("searches titles and techniques in Aprender and combines level, hand and favorite filters", async () => {
    const selected = LEARNING_SONGS.find(song => song.level === 2)!;
    vi.mocked(readLearningState).mockResolvedValue({ ...EMPTY_LEARNING_STATE, favorites: [selected.id] });
    const onOpen = vi.fn();
    render(<LearningHub area="learn" onOpen={onOpen} onImportTarget={vi.fn()} onOpenImported={vi.fn()} />);
    await waitFor(() => expect(screen.queryByText("Recuperando tu última práctica…")).not.toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("Buscar canción"), { target: { value: selected.title } });
    expect(screen.getAllByTestId("learning-song-card")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Buscar canción"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Nivel del recorrido"), { target: { value: "2" } });
    expect(screen.getAllByTestId("learning-song-card")).toHaveLength(LEARNING_SONGS.filter(song => song.level === 2).length);
    fireEvent.change(screen.getByLabelText("Técnica"), { target: { value: selected.techniques[0] } });
    fireEvent.change(screen.getByLabelText("Mano para practicar"), { target: { value: "left" } });
    fireEvent.click(screen.getByLabelText("Solo favoritas"));
    const card = screen.getByTestId("learning-song-card");
    expect(card).toHaveAttribute("data-song-id", selected.id);
    fireEvent.click(within(card).getByRole("button", { name: "Practicar" }));
    expect(onOpen).toHaveBeenCalledWith(selected.id, { hand: "left" });
    fireEvent.click(screen.getByRole("button", { name: "Restablecer filtros" }));
    expect(screen.getAllByTestId("learning-song-card")).toHaveLength(Math.min(20, LEARNING_SONGS.length));
  });

  it("does not classify a completed fragment as a complete piece in progress filters", async () => {
    const song = LEARNING_SONGS[0]!;
    const fragment: LearningCheckpoint = { songId: song.id, hand: "left", measure: 1, eventIndex: 4, tempo: 42, speedPercent: 70, completedEvents: 4, totalEvents: 4, accuracy: 1, errors: 0, mode: "learning", runId: "fragment", completed: true, range: { startMeasure: 0, endMeasure: 1 }, at: 2 };
    const other = LEARNING_SONGS[1]!;
    const { range: _fragmentRange, ...withoutRange } = fragment;
    const whole = { ...withoutRange, songId: other.id, runId: "whole" };
    expect(_fragmentRange).toBeDefined();
    vi.mocked(readLearningState).mockResolvedValue({ ...EMPTY_LEARNING_STATE, checkpoints: { [song.id]: { left: fragment }, [other.id]: { left: whole } }, achievements: { [other.id]: { left: whole } }, history: [fragment, whole] });
    render(<LearningHub area="learn" onOpen={vi.fn()} onImportTarget={vi.fn()} onOpenImported={vi.fn()} />);
    await waitFor(() => expect(screen.queryByText("Recuperando tu última práctica…")).not.toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("Avance"), { target: { value: "complete" } });
    expect(screen.getByTestId("learning-song-card")).toHaveAttribute("data-song-id", other.id);
    fireEvent.change(screen.getByLabelText("Avance"), { target: { value: "started" } });
    expect(screen.getByTestId("learning-song-card")).toHaveAttribute("data-song-id", song.id);
    fireEvent.change(screen.getByLabelText("Avance"), { target: { value: "new" } });
    expect(screen.getAllByTestId("learning-song-card")).toHaveLength(Math.min(20, LEARNING_SONGS.length - 2));
    expect(screen.getByText(`${LEARNING_SONGS.length - 2} de ${LEARNING_SONGS.length} piezas de la ruta`)).toBeInTheDocument();
  });

  it("opens the suggested next piece with a reason without requiring a passing score", async () => {
    const first = LEARNING_SONGS[0]!;
    const checkpoint: LearningCheckpoint = { songId: first.id, hand: "right", measure: 0, eventIndex: 0, tempo: 42, speedPercent: 70, completedEvents: 0, totalEvents: 8, accuracy: 0, errors: 3, mode: "learning", runId: "attempt", completed: false, at: 3 };
    vi.mocked(readLearningState).mockResolvedValue({ ...EMPTY_LEARNING_STATE, last: checkpoint, checkpoints: { [first.id]: { right: checkpoint } } });
    const onOpen = vi.fn();
    render(<LearningHub area="learn" onOpen={onOpen} onImportTarget={vi.fn()} onOpenImported={vi.fn()} />);
    await screen.findByRole("button", { name: "Continuar donde iba" });
    const suggested = screen.getByRole("region", { name: "Siguiente pieza sugerida" });
    expect(suggested).toHaveTextContent(LEARNING_SONGS[1]!.progressionReason);
    fireEvent.click(within(suggested).getByRole("button", { name: "Probar esta pieza" }));
    expect(onOpen).toHaveBeenCalledWith(LEARNING_SONGS[1]!.id, { hand: LEARNING_SONGS[1]!.hands.length === 1 ? LEARNING_SONGS[1]!.hands[0] : "both" });
    fireEvent.click(screen.getByRole("button", { name: "Repasar el fragmento actual" }));
    expect(onOpen).toHaveBeenLastCalledWith(first.id, { hand: "right", startMeasure: 0, endMeasure: 3, speedPercent: 70 });
  });

  it("saves an adjustable session and updates its actual minute allocation", async () => {
    render(<LearningHub area="learn" onOpen={vi.fn()} onImportTarget={vi.fn()} onOpenImported={vi.fn()} />);
    await waitFor(() => expect(screen.queryByText("Recuperando tu última práctica…")).not.toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("Duración de mi sesión"), { target: { value: "15" } });
    await waitFor(() => expect(saveSessionMinutes).toHaveBeenCalledWith(15));
    await screen.findByText("3 min para escuchar y localizar · 9 min con cada mano y un fragmento · 3 min para una pasada tranquila.");
  });

  it("makes every catalogue ID reachable across pages without rendering score plans initially", async () => {
    render(<LearningHub area="learn" onOpen={vi.fn()} onImportTarget={vi.fn()} onOpenImported={vi.fn()} />);
    await waitFor(() => expect(screen.queryByText("Recuperando tu última práctica…")).not.toBeInTheDocument());
    const ids: string[] = [];
    for (let page = 0; page < Math.ceil(LEARNING_SONGS.length / 20); page++) {
      ids.push(...screen.getAllByTestId("learning-song-card").map(card => card.dataset.songId!));
      expect(screen.queryByText("Tempo inicial / objetivo")).not.toBeInTheDocument();
      if ((page + 1) * 20 < LEARNING_SONGS.length) fireEvent.click(within(screen.getByRole("navigation", { name: "Páginas del recorrido" })).getByRole("button", { name: "Siguiente" }));
    }
    expect(ids).toEqual(LEARNING_SONGS.map(song => song.id));
  });

});
