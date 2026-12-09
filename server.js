import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import multer from "multer";
import path from "path";
import { fileURLToPath } from "url";
import Groq from "groq-sdk";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getGroqClient() {
    if (!process.env.GROQ_API_KEY) {
        throw new Error("GROQ_API_KEY belum diatur di environment variables.");
    }
    return new Groq({
        apiKey: process.env.GROQ_API_KEY
    });
}

app.use(cors());
app.use(express.json());

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 10 * 1024 * 1024
    }
});

// Menyajikan file frontend saat dijalankan secara lokal
// (Di Vercel, folder public/ disajikan otomatis dari CDN)
const frontendPath = path.join(__dirname, "public");
app.use(express.static(frontendPath));

// Mengecek koneksi backend
app.get("/api/health", (req, res) => {
    res.json({
        success: true,
        message: "Backend Taskly berhasil dijalankan",
        groqConfigured: Boolean(process.env.GROQ_API_KEY)
    });
});

// Analisis tugas menggunakan Groq
app.post("/api/analyze", upload.single("file"), async (req, res) => {
    try {
        const text = req.body.text || "";
        const file = req.file;

        if (!text.trim() && !file) {
            return res.status(400).json({
                success: false,
                message: "Masukkan teks atau unggah file tugas terlebih dahulu."
            });
        }

        // Memeriksa format file
        if (file) {
            const allowedTypes = [
                "text/plain",
                "application/pdf",
                "image/png",
                "image/jpeg",
                "image/webp"
            ];

            if (!allowedTypes.includes(file.mimetype)) {
                return res.status(400).json({
                    success: false,
                    message: "Format file belum didukung. Gunakan PDF, TXT, JPG, PNG, atau WEBP."
                });
            }
        }

        // PDF harus memiliki teks hasil ekstraksi
        if (
            file &&
            file.mimetype === "application/pdf" &&
            !text.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "PDF belum memiliki teks yang bisa dibaca. Untuk sementara, gunakan PDF yang teksnya bisa diseleksi atau unggah halaman sebagai gambar."
            });
        }

        // INSTRUKSI UNTUK GROQ
        const prompt = `
Kamu adalah asisten akademik Taskly yang membantu mahasiswa
memahami dan menyelesaikan tugas kuliah.

Analisis instruksi tugas berikut secara menyeluruh.

Jika diberikan gambar:
- Baca seluruh tulisan yang terlihat pada gambar.
- Kenali instruksi, judul, ketentuan, dan deadline tugas.
- Jika tulisan tidak jelas, jangan mengarang isinya.
- Analisis isi gambar sebagai instruksi tugas mahasiswa.

Jika diberikan teks dokumen:
- Baca seluruh teks dan pahami instruksinya.


Aturan:
- Gunakan bahasa Indonesia yang sederhana dan mudah dipahami.
- Analisis seluruh instruksi tugas, termasuk ketentuan dan deadline.
- Jangan mengarang informasi yang tidak tersedia.
- Buat langkah pengerjaan yang konkret, berurutan, dan mudah diikuti.
- Untuk tugas pemrograman, jelaskan tahapan praktik dan berikan kode jika diperlukan.
- Sesuaikan jumlah tasks, rules, dan steps dengan isi tugas.
- Gabungkan pekerjaan yang serupa agar tidak berulang.
- Jangan menghilangkan pekerjaan penting.
- Buat setiap penjelasan ringkas tetapi tetap informatif.

Kembalikan hasil dalam JSON berikut:

{
  "summary": "Ringkasan tugas",
  "deadline": "Deadline atau string kosong",
  "tasks": [
    "Pekerjaan yang harus diselesaikan"
  ],
  "rules": [
    "Ketentuan tugas"
  ],
  "steps": [
    "Langkah pengerjaan secara konkret dan berurutan"
  ]
}

Pastikan seluruh properti tersedia dan tipe datanya benar.
Jangan gunakan Markdown code fence.
`;

        // MENYIAPKAN KONTEN UNTUK GROQ
        const content = [
            {
                type: "text",
                text: text.trim()
                    ? `${prompt}\n\nINSTRUKSI TUGAS:\n${text}`
                    : prompt
            }
        ];

        // MEMPROSES FILE
        if (file) {
            if (file.mimetype === "text/plain") {
                content[0].text +=
                    "\n\nISI FILE TXT:\n" +
                    file.buffer.toString("utf-8");
            }

            // Mengirim gambar sebagai Base64
            else if (file.mimetype.startsWith("image/")) {
                content.push({
                    type: "image_url",
                    image_url: {
                        url: `data:${file.mimetype};base64,${file.buffer.toString("base64")}`
                    }
                });
            }

            // PDF menggunakan teks hasil ekstraksi dari frontend
        }

        // MENGIRIM PERMINTAAN KE GROQ
        const groq = getGroqClient();

        const response = await groq.chat.completions.create({
            model: "qwen/qwen3.8-27b",

            messages: [
                {
                    role: "user",
                    content
                }
            ],

            response_format: {
                type: "json_object"
            },

            reasoning_effort: "none",
            reasoning_format: "hidden",
            temperature: 0.2,
            max_completion_tokens: 4096
        });

        if (response.choices[0]?.finish_reason === "length") {
            throw new Error(
                "Hasil analisis terlalu panjang. Silakan coba dengan dokumen yang lebih singkat."
            );
        }

        // MENGAMBIL HASIL GROQ
        const answer = response.choices[0]?.message?.content;

        if (!answer) {
            throw new Error("Groq tidak memberikan hasil analisis.");
        }

        const result = JSON.parse(answer);

        // VALIDASI HASIL ANALISIS
        if (
            !result ||
            typeof result.summary !== "string" ||
            typeof result.deadline !== "string" ||
            !Array.isArray(result.tasks) ||
            !Array.isArray(result.rules) ||
            !Array.isArray(result.steps)
        ) {
            throw new Error("Format hasil analisis Groq tidak sesuai.");
        }

        // MENGIRIM HASIL KE FRONTEND
        return res.json({
            success: true,
            result
        });

    } catch (error) {
        console.error("Groq Error:", error);

        return res.status(500).json({
            success: false,
            message: error.message || "Terjadi kesalahan saat menganalisis tugas."
        });
    }
});

// Export Express app untuk Vercel Functions
export default app;

// Menjalankan server lokal (tidak dijalankan saat di Vercel)
if (!process.env.VERCEL) {
    app.listen(PORT, () => {
        console.log(`Taskly berjalan di http://localhost:${PORT}`);
    });
}
