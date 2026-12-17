import fs from 'fs';
import path from 'path';
import {
  DEFAULT_RULE_THRESHOLDS,
  type DebugBrowserSettings,
  type RuleThresholds
} from '../../shared/types';

export function extractDomain(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname || '';
  } catch {
    return '';
  }
}

export class SettingsStore {
  private readonly filePath: string | null;
  private settings: DebugBrowserSettings;

  constructor(filePath: string | null = null) {
    this.filePath = filePath;
    this.settings = this.load();
  }

  private createDefault(): DebugBrowserSettings {
    return {
      thresholds: { ...DEFAULT_RULE_THRESHOLDS },
      globalMutedRules: [],
      mutedRulesByDomain: {}
    };
  }

  private load(): DebugBrowserSettings {
    if (!this.filePath) return this.createDefault();
    try {
      if (!fs.existsSync(this.filePath)) {
        return this.createDefault();
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<DebugBrowserSettings>;
      return {
        thresholds: {
          ...DEFAULT_RULE_THRESHOLDS,
          ...(raw.thresholds ?? {})
        },
        globalMutedRules: Array.isArray(raw.globalMutedRules) ? raw.globalMutedRules : [],
        mutedRulesByDomain:
          raw.mutedRulesByDomain && typeof raw.mutedRulesByDomain === 'object'
            ? raw.mutedRulesByDomain
            : {}
      };
    } catch {
      return this.createDefault();
    }
  }

  private save(): void {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.settings, null, 2), 'utf-8');
    } catch (err) {
      console.warn('[SettingsStore] Failed to persist settings:', err);
    }
  }

  public getSettings(): DebugBrowserSettings {
    return {
      thresholds: { ...this.settings.thresholds },
      globalMutedRules: [...this.settings.globalMutedRules],
      mutedRulesByDomain: Object.fromEntries(
        Object.entries(this.settings.mutedRulesByDomain).map(([domain, rules]) => [
          domain,
          [...rules]
        ])
      )
    };
  }

  public getThresholds(): RuleThresholds {
    return { ...this.settings.thresholds };
  }

  public updateThresholds(patch: Partial<RuleThresholds>): DebugBrowserSettings {
    const next = { ...this.settings.thresholds };
    for (const [key, val] of Object.entries(patch) as Array<[keyof RuleThresholds, number]>) {
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        next[key] = val;
      }
    }
    this.settings.thresholds = next;
    this.save();
    return this.getSettings();
  }

  public reset(): DebugBrowserSettings {
    this.settings = this.createDefault();
    this.save();
    return this.getSettings();
  }

  public getEffectiveMutedRules(domain: string): string[] {
    const set = new Set<string>(this.settings.globalMutedRules);
    if (domain && this.settings.mutedRulesByDomain[domain]) {
      for (const ruleId of this.settings.mutedRulesByDomain[domain]) {
        set.add(ruleId);
      }
    }
    return Array.from(set);
  }

  public toggleMutedRule(ruleId: string, domain?: string): DebugBrowserSettings {
    if (!domain) {
      const idx = this.settings.globalMutedRules.indexOf(ruleId);
      if (idx >= 0) {
        this.settings.globalMutedRules.splice(idx, 1);
      } else {
        this.settings.globalMutedRules.push(ruleId);
      }
    } else {
      const list = this.settings.mutedRulesByDomain[domain] ?? [];
      const idx = list.indexOf(ruleId);
      if (idx >= 0) {
        list.splice(idx, 1);
        if (list.length === 0) {
          delete this.settings.mutedRulesByDomain[domain];
        } else {
          this.settings.mutedRulesByDomain[domain] = list;
        }
      } else {
        this.settings.mutedRulesByDomain[domain] = [...list, ruleId];
      }
    }
    this.save();
    return this.getSettings();
  }

  public removeMutedRule(ruleId: string, domain?: string): DebugBrowserSettings {
    if (!domain) {
      this.settings.globalMutedRules = this.settings.globalMutedRules.filter((r) => r !== ruleId);
    } else if (this.settings.mutedRulesByDomain[domain]) {
      const next = this.settings.mutedRulesByDomain[domain].filter((r) => r !== ruleId);
      if (next.length === 0) {
        delete this.settings.mutedRulesByDomain[domain];
      } else {
        this.settings.mutedRulesByDomain[domain] = next;
      }
    }
    this.save();
    return this.getSettings();
  }
}
