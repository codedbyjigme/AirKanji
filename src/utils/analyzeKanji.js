const OCR_API_KEY = import.meta.env.VITE_OCR_SPACE_API_KEY || "helloworld";

/**
 * Un-mirrors the drawing canvas, converts neon strokes into crisp black ink
 * on a white background, extracts the Kanji via OCR.space (Engine 2, Japanese),
 * and enriches it with readings & meanings from kanjiapi.dev.
 */
export async function analyzeKanjiCanvas(drawingCanvas) {
  if (!drawingCanvas) return null;

  // 1. Create an offscreen canvas with solid white background + dark ink strokes
  const exportCanvas = document.createElement("canvas");
  exportCanvas.width = drawingCanvas.width;
  exportCanvas.height = drawingCanvas.height;
  const ctx = exportCanvas.getContext("2d");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

  // Un-mirror horizontally and turn bright brush strokes into solid black ink for OCR
  ctx.save();
  ctx.translate(exportCanvas.width, 0);
  ctx.scale(-1, 1);
  ctx.filter = "brightness(0)";
  ctx.drawImage(drawingCanvas, 0, 0);
  ctx.restore();

  const base64Image = exportCanvas.toDataURL("image/png");

  // 2. Send to OCR.space Free API (Engine 2 is best for single characters & handwriting)
  const formData = new FormData();
  formData.append("apikey", OCR_API_KEY);
  formData.append("base64Image", base64Image);
  formData.append("language", "jpn");
  formData.append("OCREngine", "2");
  formData.append("scale", "true");
  formData.append("isTable", "false");

  const ocrResponse = await fetch("https://api.ocr.space/parse/image", {
    method: "POST",
    body: formData,
  });

  if (!ocrResponse.ok) {
    throw new Error(`OCR.space HTTP error: ${ocrResponse.status}`);
  }

  const ocrData = await ocrResponse.json();

  if (ocrData.IsErroredOnProcessing) {
    const errMsg = Array.isArray(ocrData.ErrorMessage)
      ? ocrData.ErrorMessage.join(", ")
      : ocrData.ErrorMessage || "OCR processing failed.";
    throw new Error(errMsg);
  }

  const rawParsedText = ocrData?.ParsedResults?.[0]?.ParsedText || "";
  // Strip whitespace/punctuation and grab the first Japanese character (Kanji, Hiragana, or Katakana)
  const cleanedText = rawParsedText.replace(/\s+/g, "").trim();
  const japaneseMatch = cleanedText.match(/[\u4E00-\u9FAF\u3400-\u4DBF\u3040-\u309F\u30A0-\u30FF]/);
  const detectedChar = japaneseMatch ? japaneseMatch[0] : cleanedText.charAt(0);

  if (!detectedChar) {
    return {
      kanji: "?",
      reading: "No character detected",
      onyomi: "—",
      kunyomi: "—",
      meaning: "Unrecognized Stroke",
      detailedMeaning: "Try drawing larger strokes with the Bold brush size and pause briefly after finishing.",
      strokeCount: 0,
      exampleWord: "—",
      confidence: "Low",
    };
  }

  // 3. Look up readings, stroke count & English meanings from free KanjiAPI
  try {
    const dictRes = await fetch(
      `https://kanjiapi.dev/v1/kanji/${encodeURIComponent(detectedChar)}`
    );

    if (dictRes.ok) {
      const dict = await dictRes.json();
      const onyomi = dict.on_readings?.length ? dict.on_readings.join(", ") : "—";
      const kunyomi = dict.kun_readings?.length ? dict.kun_readings.join(", ") : "—";
      const combinedReading = [dict.kun_readings?.[0], dict.on_readings?.[0]]
        .filter(Boolean)
        .join(" / ") || "Kana / Symbol";
      const primaryMeaning = dict.meanings?.[0]
        ? capitalize(dict.meanings[0])
        : "Recognized Character";
      const allMeanings = dict.meanings?.length
        ? dict.meanings.map(capitalize).join(", ")
        : "Japanese character recognized via OCR.space.";

      return {
        kanji: detectedChar,
        reading: combinedReading,
        onyomi,
        kunyomi,
        meaning: primaryMeaning,
        detailedMeaning: `Meanings: ${allMeanings}.`,
        strokeCount: dict.stroke_count || 0,
        exampleWord: dict.heisig_en ? `Keyword: ${capitalize(dict.heisig_en)}` : allMeanings,
        confidence: "High",
      };
    }
  } catch (dictErr) {
    console.warn("KanjiAPI lookup skipped:", dictErr);
  }

  // Fallback if character is Kana (hiragana/katakana) or not in Kanji dictionary
  return {
    kanji: detectedChar,
    reading: detectedChar,
    onyomi: "—",
    kunyomi: detectedChar,
    meaning: "Japanese Kana / Character",
    detailedMeaning: `Recognized character "${detectedChar}" via OCR.space Japanese engine.`,
    strokeCount: 0,
    exampleWord: "—",
    confidence: "Medium",
  };
}

function capitalize(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : "";
}