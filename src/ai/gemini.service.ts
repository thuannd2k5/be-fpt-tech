import { Injectable, ServiceUnavailableException, HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class GeminiService {
  private lastCalls = new Map<string, number>();

  constructor(private readonly config: ConfigService) {}

  async generateJson(userId: string, instructions: string, input: unknown, schema: object): Promise<unknown> {
    const key = this.config.get<string>('GEMINI_API_KEY')?.trim();
    if (!key) throw new ServiceUnavailableException('AI chưa được cấu hình.');
    const model = this.config.get<string>('GEMINI_MODEL')?.trim() || 'gemini-3.1-flash-lite';
    if (!/^gemini-[a-z0-9.-]+$/.test(model)) throw new ServiceUnavailableException('Mô hình AI chưa được cấu hình đúng.');

    const now = Date.now();
    const cooldown = 6000;
    for (const [id, at] of this.lastCalls) {
      if (now - at >= cooldown) this.lastCalls.delete(id);
    }
    if (this.lastCalls.has(userId)) throw new HttpException('Vui lòng chờ vài giây trước khi gửi yêu cầu AI tiếp theo.', 429);
    this.lastCalls.set(userId, now);

    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instructions }] },
        contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
        generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, temperature: 0.2 },
      }),
      signal: AbortSignal.timeout(35000),
    }).catch(() => { throw new ServiceUnavailableException('Không thể kết nối dịch vụ AI.'); });

    if (response.status === 404) throw new ServiceUnavailableException('Mô hình AI không khả dụng. Vui lòng kiểm tra GEMINI_MODEL.');
    if (response.status === 429) throw new HttpException('Dịch vụ AI đang đạt giới hạn sử dụng.', 429);
    if (!response.ok) throw new ServiceUnavailableException('Dịch vụ AI tạm thời không khả dụng.');
    try {
      const result = await response.json() as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
      const text = result.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text || '').join('');
      if (!text) throw new Error();
      return JSON.parse(text);
    } catch {
      throw new ServiceUnavailableException('AI trả về dữ liệu chưa hợp lệ.');
    }
  }
}
