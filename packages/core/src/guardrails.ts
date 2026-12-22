import type { BudgetSummary } from '@airdirector/shared';

export interface BudgetCheckResult {
  allowed: boolean;
  level: BudgetSummary['level'];
  requiresConfirmation: boolean;
  projectedTodayCny: number;
  projectedSessionCny: number;
  reason?: string;
}

export class BudgetGuard {
  static evaluate(
    summary: Pick<
      BudgetSummary,
      'todaySpentCny' | 'dailyLimitCny' | 'sessionSpentCny' | 'sessionLimitCny'
    >,
    estimatedCostCny: number,
    cacheHit = false
  ): BudgetCheckResult {
    if (estimatedCostCny < 0) {
      throw new Error('Estimated cost must be non-negative.');
    }

    if (cacheHit || estimatedCostCny === 0) {
      return {
        allowed: true,
        level: 'ok',
        requiresConfirmation: false,
        projectedTodayCny: summary.todaySpentCny,
        projectedSessionCny: summary.sessionSpentCny,
        reason: cacheHit ? 'Cache hit: ¥0.00 cost.' : undefined,
      };
    }

    const projectedTodayCny = Number((summary.todaySpentCny + estimatedCostCny).toFixed(4));
    const projectedSessionCny = Number((summary.sessionSpentCny + estimatedCostCny).toFixed(4));

    const overDaily = summary.dailyLimitCny > 0 && projectedTodayCny > summary.dailyLimitCny;
    const overSession =
      summary.sessionLimitCny > 0 && projectedSessionCny > summary.sessionLimitCny;

    if (overDaily || overSession) {
      return {
        allowed: false,
        level: 'blocked',
        requiresConfirmation: true,
        projectedTodayCny,
        projectedSessionCny,
        reason: overDaily
          ? `Exceeds daily budget limit (¥${projectedTodayCny.toFixed(2)} > ¥${summary.dailyLimitCny.toFixed(2)}).`
          : `Exceeds session budget limit (¥${projectedSessionCny.toFixed(2)} > ¥${summary.sessionLimitCny.toFixed(2)}).`,
      };
    }

    const nearDaily =
      summary.dailyLimitCny > 0 && projectedTodayCny >= summary.dailyLimitCny * 0.8;
    const nearSession =
      summary.sessionLimitCny > 0 && projectedSessionCny >= summary.sessionLimitCny * 0.8;

    if (nearDaily || nearSession) {
      return {
        allowed: true,
        level: 'warn',
        requiresConfirmation: false,
        projectedTodayCny,
        projectedSessionCny,
        reason: 'Approaching budget limit (>= 80%).',
      };
    }

    return {
      allowed: true,
      level: 'ok',
      requiresConfirmation: false,
      projectedTodayCny,
      projectedSessionCny,
    };
  }
}

export interface CircuitBreakerState {
  failStreak: number;
  triggered: boolean;
  recommendedAction: 'continue' | 'fallback_previz_or_keyframe';
  message?: string;
}

export const FAIL_STREAK_LIMIT = 2;

export class CircuitBreaker {
  static evaluate(failStreak: number): CircuitBreakerState {
    if (failStreak >= FAIL_STREAK_LIMIT) {
      return {
        failStreak,
        triggered: true,
        recommendedAction: 'fallback_previz_or_keyframe',
        message: `该镜头已连续失败 ${failStreak} 次，建议回退至 Godot 机位预演或 Gemini 首尾帧锚定。`,
      };
    }
    return {
      failStreak,
      triggered: false,
      recommendedAction: 'continue',
    };
  }

  static onFailure(currentFailStreak: number): CircuitBreakerState {
    return CircuitBreaker.evaluate(currentFailStreak + 1);
  }

  static onSuccess(): CircuitBreakerState {
    return CircuitBreaker.evaluate(0);
  }
}
