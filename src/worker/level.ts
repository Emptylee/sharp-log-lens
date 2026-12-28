// 级别归一化（spec §5.3）：大小写不敏感；warning→WARN、err→ERROR；
// 无法识别或缺失 → INFO，并计入「未知级别」计数（由调用方累加）。
import { LEVEL_DEBUG, LEVEL_ERROR, LEVEL_INFO, LEVEL_WARN, type LevelCode } from '../data/columnar';

export interface NormalizedLevel {
  code: LevelCode;
  /** 值为缺失或不认识的级别，已按 spec §5.3 归入 INFO */
  unknown: boolean;
}

export function normalizeLevel(value: unknown): NormalizedLevel {
  if (value === null || value === undefined) return { code: LEVEL_INFO, unknown: true };

  switch (String(value).trim().toLowerCase()) {
    case 'error':
    case 'err':
      return { code: LEVEL_ERROR, unknown: false };
    case 'warn':
    case 'warning':
      return { code: LEVEL_WARN, unknown: false };
    case 'info':
      return { code: LEVEL_INFO, unknown: false };
    case 'debug':
      return { code: LEVEL_DEBUG, unknown: false };
    default:
      return { code: LEVEL_INFO, unknown: true };
  }
}
