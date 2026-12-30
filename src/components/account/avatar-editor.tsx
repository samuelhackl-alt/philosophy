"use client";

import { useRef, useState, useTransition, type ChangeEvent, type ReactNode } from "react";

import { removeAvatarAction, setAvatarAction } from "@/app/_actions/settings";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { initialFormState } from "@/lib/form-state";
import { actionFailureMessage } from "@/lib/submit-failure";

import { AVATAR_SIZE, centeredSquare } from "./logic";

type Drawable = { source: CanvasImageSource; width: number; height: number; release: () => void };

/** Liest ein Bild so, dass es auf eine Zeichenfläche passt – mit Ersatzweg für ältere Browser. */
async function loadImage(file: File): Promise<Drawable> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch {
      // weiter mit dem <img>-Weg (z. B. HEIC in Safari)
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("unlesbar"));
      image.src = url;
    });
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, release: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/** Mittiger quadratischer Ausschnitt, auf 256 px verkleinert, als JPEG. */
async function squareJpeg(file: File): Promise<Blob> {
  const image = await loadImage(file);
  try {
    const { sx, sy, side } = centeredSquare(image.width, image.height);
    if (side < 1) throw new Error("leer");
    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("keine Zeichenfläche");
    // JPEG kennt keine Durchsicht: durchsichtige Stellen werden weiß statt schwarz.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    context.imageSmoothingQuality = "high";
    context.drawImage(image.source, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("kein Bild"))), "image/jpeg", 0.88);
    });
  } finally {
    image.release();
  }
}

type Message = { tone: "success" | "error"; text: string };

/**
 * Profilbild wählen und entfernen. Das Bild wird im Browser mittig quadratisch zugeschnitten
 * und auf 256 px verkleinert; hochgeladen wird nur dieses kleine Bild. `children` ist das
 * aktuelle Profilbild (<Avatar>), das der Server nach dem Speichern neu liefert.
 */
export function AvatarEditor({ hasPicture, children }: { hasPicture: boolean; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [working, setWorking] = useState<"upload" | "remove" | null>(null);
  const [, startTransition] = useTransition();

  function onChoose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Dieselbe Datei soll sich direkt noch einmal wählen lassen.
    event.target.value = "";
    if (!file || working) return;
    setMessage(null);
    setWorking("upload");
    startTransition(async () => {
      try {
        let blob: Blob;
        try {
          blob = await squareJpeg(file);
        } catch {
          setMessage({ tone: "error", text: "Dieses Bild lässt sich nicht lesen. Nimm bitte ein Foto im Format JPEG, PNG oder WebP." });
          return;
        }
        const data = new FormData();
        data.set("avatar", new File([blob], "profilbild.jpg", { type: "image/jpeg" }));
        const result = await setAvatarAction(initialFormState, data);
        const text = result.message ?? result.errors?.avatar;
        setMessage(text ? { tone: result.ok ? "success" : "error", text } : null);
      } catch (error) {
        setMessage({ tone: "error", text: actionFailureMessage(error, "Das Bild konnte nicht hochgeladen werden. Prüf deine Verbindung und versuch es noch einmal.") });
      } finally {
        setWorking(null);
      }
    });
  }

  function remove() {
    if (working) return;
    setMessage(null);
    setWorking("remove");
    startTransition(async () => {
      try {
        const result = await removeAvatarAction();
        setMessage(result.ok ? { tone: "success", text: "Dein Profilbild ist entfernt." } : { tone: "error", text: result.error });
      } catch (error) {
        setMessage({ tone: "error", text: actionFailureMessage(error, "Das hat nicht geklappt. Prüf deine Verbindung und versuch es noch einmal.") });
      } finally {
        setWorking(null);
      }
    });
  }

  return (
    <div className="avataredit">
      <div className="avataredit__row">
        {children}
        <div className="avataredit__text">
          <p className="avataredit__title">Profilbild</p>
          <p className="form__note">
            {hasPicture
              ? "Dein Bild wird rund angezeigt."
              : "Ohne eigenes Bild zeigen wir deine Anfangsbuchstaben auf einer Scheibe, deren Farbe aus deinem Namen entsteht."}
          </p>
          <div className="avataredit__actions">
            {/* Das Dateifeld selbst bleibt unsichtbar; der Knopf öffnet die Auswahl. */}
            <input ref={input} type="file" name="avatar-file" accept="image/jpeg,image/png,image/webp" hidden tabIndex={-1} aria-hidden="true" onChange={onChoose} data-testid="avatar-file" />
            <Button size="s" icon="bild" busy={working === "upload"} onClick={() => input.current?.click()}>
              {hasPicture ? "Anderes Bild wählen" : "Bild wählen"}
            </Button>
            {hasPicture ? (
              <Button size="s" variant="quiet" busy={working === "remove"} onClick={remove}>
                Bild entfernen
              </Button>
            ) : null}
          </div>
        </div>
      </div>
      <div aria-live="polite">{message ? <Notice tone={message.tone}>{message.text}</Notice> : null}</div>
    </div>
  );
}
