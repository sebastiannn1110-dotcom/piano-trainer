import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDatabase } from "@/core/storage/database";
import { downloadBlob } from "@/features/transcription/infrastructure/library";
import { LEARNING_SONGS } from "../domain/learning-songs";
import { EMPTY_LEARNING_STATE, PERSONAL_TARGET_ID, exportLearningBackup, restoreLearningBackup, listImportedScores, readLearningState, toggleLearningFavorite, type ImportedScore, type LearningCheckpoint } from "../application/learning-storage";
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

  it("offers all ten pieces and opens a planned hand and fragment without inserting catalogue rows", async () => {
    const onOpen = vi.fn();
    render(<LearningHub area="learn" onOpen={onOpen} onImportTarget={vi.fn()} onOpenImported={vi.fn()} />);
    await waitFor(() => expect(screen.queryByText("Recuperando tu última práctica…")).not.toBeInTheDocument());
    expect(screen.getAllByTestId("learning-song-card")).toHaveLength(10);
    const first = screen.getAllByTestId("learning-song-card")[0]!;
    fireEvent.click(within(first).getByText("Plan y detalles de la pieza"));
    fireEvent.click(within(first).getByRole("button", { name: "Responder con la izquierda" }));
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
});
