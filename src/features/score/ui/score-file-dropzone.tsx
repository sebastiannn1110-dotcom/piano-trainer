"use client";

import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { NoteIcon } from "@/components/icons";
import { isScorePreparing, type ScoreSession, type ScoreSessionSnapshot } from "@/features/score/application/score-session";
import { detectScoreFileFormat } from "@/features/score/infrastructure/score-file-format";
import styles from "./score-practice-workspace.module.css";

function scoreHeader(file: File): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No pudimos leer el archivo."));
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(file.slice(0, 4096));
  });
}

export function ScoreFileDropzone({ session, snapshot, onImported, omrEnabled = true }: {
  readonly session: ScoreSession;
  readonly snapshot: ScoreSessionSnapshot;
  readonly onImported?: () => void;
  readonly omrEnabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const selection = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const helpId = useId();
  const busy = isScorePreparing(snapshot.status);
  const importing = busy && snapshot.requestedBuiltInId === null && fileName !== "";
  const converting = snapshot.status === "converting";
  const importedName = snapshot.selectedBuiltInId === null ? snapshot.document?.sourceName : null;

  useEffect(() => {
    // Dropping beside the box must not navigate away and lose the practice session.
    const preventFileNavigation = (event: globalThis.DragEvent) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", preventFileNavigation);
    window.addEventListener("drop", preventFileNavigation);
    return () => {
      selection.current += 1;
      window.removeEventListener("dragover", preventFileNavigation);
      window.removeEventListener("drop", preventFileNavigation);
    };
  }, []);

  async function importFiles(files: FileList | null) {
    const selectionId = ++selection.current;
    dragDepth.current = 0;
    setDragging(false);
    if (files === null || files.length === 0) return;
    if (files.length !== 1) {
      setSelectionError("Arrastra una sola partitura cada vez.");
      return;
    }
    setSelectionError(null);
    const file = files[0]!;
    if (!omrEnabled) {
      try {
        const format = detectScoreFileFormat(await scoreHeader(file));
        if (selection.current !== selectionId) return;
        if (format !== "musicxml" && format !== "mxl") {
          setSelectionError("Aquí puedes importar MusicXML o MXL. Convierte PDF e imágenes en Piano Trainer local y trae la partitura resultante.");
          return;
        }
      } catch {
        if (selection.current === selectionId) setSelectionError("No pudimos leer el archivo. Vuelve a seleccionarlo.");
        return;
      }
    }
    setFileName(file.name);
    void session.importFile(file).then(() => { const current = session.getSnapshot(); if (current.status === "ready" && !current.importError && current.document?.sourceName === file.name) onImported?.(); });
  }

  function isFileDrag(event: DragEvent) {
    return Array.from(event.dataTransfer.types).includes("Files");
  }

  return (
    <div className={styles.dropzoneGroup}>
      <input
        ref={inputRef}
        className={styles.fileInput}
        type="file"
        accept={omrEnabled ? undefined : ".musicxml,.xml,.mxl"}
        tabIndex={-1}
        aria-label="Archivo de partitura"
        onChange={(event) => {
          void importFiles(event.currentTarget.files);
          event.currentTarget.value = "";
        }}
      />
      <button
        type="button"
        className={styles.dropzone}
        data-dragging={dragging}
        data-testid="score-file-dropzone"
        aria-label="Arrastrar o seleccionar una partitura"
        aria-describedby={helpId}
        aria-busy={busy}
        onClick={() => inputRef.current?.click()}
        onDragEnter={(event) => {
          if (!isFileDrag(event)) return;
          event.preventDefault();
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(event) => {
          if (!isFileDrag(event)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          void importFiles(event.dataTransfer.files);
        }}
      >
        <NoteIcon />
        <span className={styles.dropzoneText}>
          <strong>{dragging ? "Suelta tu partitura aquí" : converting ? "Reconociendo las notas…" : importing ? "Preparando tu partitura…" : "Arrastra tu partitura aquí"}</strong>
          <span>{importing ? fileName : importedName ? `Cargada: ${importedName}` : "o haz clic para buscar un archivo"}</span>
        </span>
      </button>
      <p id={helpId} className={styles.dropzoneHelp}>
        {omrEnabled ? <>MusicXML, MXL, PDF, PNG, JPG, TIFF o BMP · Hasta 20 MB. Convertimos PDF e imágenes de partituras en este equipo; revisa las notas reconocidas antes de practicar.</> : <>MusicXML o MXL · Hasta 20 MB. La conversión de PDF e imágenes se realiza en Piano Trainer local.</>}
      </p>
      {selectionError === null ? null : <p role="alert" className={styles.dropzoneError}>{selectionError}</p>}
    </div>
  );
}
