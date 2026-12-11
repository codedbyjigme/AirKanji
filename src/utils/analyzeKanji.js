import { GoogleGenAI, Type } from "@google/genai";

const ai = new GoogleGenAI({
  apiKey: import.meta.env.VITE_GEMINI_API_KEY,
});

export async function analyzeKanjiCanvas(drawingCanvas) {
  if (!drawingCanvas) return null;

  const exportCanvas = document.createElement("canvas");
  exportCanvas.width = drawingCanvas.width;
  exportCanvas.height = drawingCanvas.height;
  const ctx = exportCanvas.getContext("2d");

  // Dark slate background ensures all brush colors (including White, Cyan, Gold) stay high-contrast
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

  // Un-mirror horizontally to match what the user saw on screen
  ctx.translate(exportCanvas.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(drawingCanvas, 0, 0);

  const base64Image = exportCanvas.toDataURL("image/png").split(",")[1];

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      {
        inlineData: {
          mimeType: "image/png",
          data: base64Image,
        },
      },
      "Identify the handwritten Japanese Kanji (or Kana) drawn in this image. Even if the air-drawn strokes are slightly messy or disconnected, determine the closest intended character and provide its readings, English meanings, stroke count, and one common example word.",
    ],
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          kanji: {
            type: Type.STRING,
            description: "The single recognized Japanese Kanji or Kana character (e.g., 水, 空, 愛). Return '?' if unrecognizable.",
          },
          reading: {
            type: Type.STRING,
            description: "Combined main reading in kana and romaji (e.g., みず / スイ (mizu / sui)).",
          },
          onyomi: {
            type: Type.STRING,
            description: "On'yomi reading in katakana and romaji (e.g., スイ (sui)), or '—' if none.",
          },
          kunyomi: {
            type: Type.STRING,
            description: "Kun'yomi reading in hiragana and romaji (e.g., みず (mizu)), or '—' if none.",
          },
          meaning: {
            type: Type.STRING,
            description: "Primary English meaning (e.g., Water).",
          },
          detailedMeaning: {
            type: Type.STRING,
            description: "1-2 sentence explanation of the kanji's meanings and usage.",
          },
          strokeCount: {
            type: Type.INTEGER,
            description: "Standard stroke count of the kanji.",
          },
          exampleWord: {
            type: Type.STRING,
            description: "One common Japanese word using this kanji with reading and meaning (e.g., 水曜日 (すいようび) - Wednesday).",
          },
          confidence: {
            type: Type.STRING,
            description: "High, Medium, or Low",
          },
        },
        required: [
          "kanji",
          "reading",
          "onyomi",
          "kunyomi",
          "meaning",
          "detailedMeaning",
          "strokeCount",
          "exampleWord",
          "confidence",
        ],
      },
    },
  });

  return JSON.parse(response.text);
}