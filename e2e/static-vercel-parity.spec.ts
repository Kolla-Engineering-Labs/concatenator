/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { test, expect } from '@playwright/test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

test.describe('Vercel Static Host Parity (Browser Mode)', () => {
  test('boots with zero /api/* calls and concatenates in-browser via @concatenator/core', async ({
    page,
  }) => {
    const blockedApiCalls: string[] = []
    const consoleErrors: string[] = []
    const pageErrors: string[] = []

    // Hard network firewall: static hosts must NEVER attempt /api/* calls
    await page.route('**/api/**', async (route) => {
      blockedApiCalls.push(
        `${route.request().method()} ${route.request().url()}`
      )
      await route.abort('failed')
    })

    // Stub Vercel edge-injected telemetry scripts not present in local vite preview
    await page.route('**/_vercel/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: '',
      })
    })

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text())
      }
    })
    page.on('pageerror', (err) => {
      pageErrors.push(err.message)
    })

    await page.goto('/')
    await page.waitForLoadState('networkidle')

    // Confirm we are genuinely on a non-loopback hostname
    const hostname = await page.evaluate(() => window.location.hostname)
    expect(hostname).toBe('vercel-preview.localhost')

    // Ingest a temporary project directory via the webkitdirectory input
    const tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'concatenator-static-e2e-')
    )
    try {
      await fs.writeFile(
        path.join(tempDir, 'hello.ts'),
        'export const greeting = "hello from vercel"\n',
        'utf-8'
      )

      const fileInput = page
        .locator('input[type="file"][webkitdirectory]')
        .first()
      await fileInput.setInputFiles(tempDir)

      // Trigger Concatenate & Download and capture the client-side Blob download
      const downloadButton = page.getByRole('button', {
        name: /Concatenate & Download/,
      })
      await expect(downloadButton).toBeEnabled()

      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 30000 }),
        downloadButton.click(),
      ])
      expect(download.suggestedFilename()).toMatch(
        /^concatenator-export-\d+\.(md|xml|txt)$/
      )

      const downloadPath = await download.path()
      expect(downloadPath).toBeTruthy()
      const content = await fs.readFile(downloadPath!, 'utf-8')
      expect(content).toContain('hello.ts')
      expect(content).toContain('hello from vercel')
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true })
    }

    // Zero-backend & zero-error assertions
    expect(blockedApiCalls).toEqual([])
    expect(pageErrors).toEqual([])
    expect(consoleErrors).toEqual([])
  })
})
