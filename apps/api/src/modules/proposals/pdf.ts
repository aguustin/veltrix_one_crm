import { existsSync } from 'node:fs';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { Branding } from '@crm/contracts';
import type { ProposalTemplate } from '@crm/db';
import type { Browser } from 'puppeteer-core';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import type { Tx } from '../../core/db/prisma.service';

const CANDIDATES = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

/**
 * PDF de propuestas con Chromium sin interfaz, en el worker. El HTML es autosuficiente: la página
 * no tiene red ni JavaScript, así que el contenido del usuario no puede cargar nada.
 */
@Injectable()
export class PdfRenderer implements OnModuleDestroy {
  private readonly logger = new Logger(PdfRenderer.name);
  private browser?: Promise<Browser>;

  constructor(@Inject(ENV) private readonly env: Env) {}

  async render(html: string, pageSize: 'A4' | 'Letter'): Promise<Buffer> {
    const browser = await this.launch();
    const page = await browser.newPage();
    try {
      await page.setJavaScriptEnabled(false);
      await page.setRequestInterception(true);
      page.on('request', (r) => {
        if (r.url().startsWith('data:')) void r.continue();
        else void r.abort();
      });
      await page.setContent(html, { waitUntil: 'load', timeout: 20_000 });
      await page.emulateMediaType('print');
      const pdf = await page.pdf({
        format: pageSize === 'Letter' ? 'letter' : 'a4',
        printBackground: true,
        preferCSSPageSize: true,
      });
      return Buffer.from(pdf);
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  async onModuleDestroy(): Promise<void> {
    const browser = await this.browser?.catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }

  private launch(): Promise<Browser> {
    if (!this.browser) {
      const executablePath = this.env.PDF_CHROMIUM_PATH ?? CANDIDATES.find((c) => existsSync(c));
      if (!executablePath) throw new Error('No se encontró Chromium: definir PDF_CHROMIUM_PATH');
      this.browser = import('puppeteer-core').then(({ default: puppeteer }) =>
        puppeteer.launch({
          executablePath,
          headless: true,
          args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
        }),
      );
      this.browser
        .then((b) =>
          b.on('disconnected', () => {
            this.logger.warn('Chromium se cerró; se reinicia en el próximo PDF');
            this.browser = undefined;
          }),
        )
        .catch(() => {
          this.browser = undefined;
        });
    }
    return this.browser;
  }
}

/** Marca resuelta para el documento. */
export interface ResolvedBranding {
  companyName: string;
  logoDataUrl: string | null;
  primaryColor: string;
  accentColor: string;
  font: 'sans' | 'serif';
}

/**
 * DP10: de dónde sale la marca del documento. Hoy, de la plantilla de propuesta; cuando exista el
 * contrato de plataforma C10 se agrega otra implementación sin tocar el resto.
 */
export interface BrandingSource {
  resolve(tx: Tx, template: ProposalTemplate | null): Promise<ResolvedBranding>;
}
export const BRANDING_SOURCE = Symbol('BrandingSource');

@Injectable()
export class TemplateBranding implements BrandingSource {
  async resolve(tx: Tx, template: ProposalTemplate | null): Promise<ResolvedBranding> {
    const b = (template?.branding ?? {}) as Partial<Branding>;
    const org = await tx.organizationRef.findFirst({ select: { name: true } });
    return {
      companyName: b.companyName ?? org?.name ?? '',
      logoDataUrl: b.logoDataUrl ?? null,
      primaryColor: b.primaryColor ?? '#3D3DF5',
      accentColor: b.accentColor ?? '#111827',
      font: b.font ?? 'sans',
    };
  }
}
