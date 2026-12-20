# Member data protection

The repository is public, so member data is committed only as encrypted copies (`website/data/<name>.json.enc`). The website and the workflows decrypt them with the `TSL_DATA_KEY` secret. Files on the public list in `website/lib/data-vault.mjs` stay plain; any new dataset is protected unless it is added to that list.

## One-time setup

1. Create a key on your computer: `openssl rand -base64 32`. Save it in a password manager. If it is lost, the encrypted history files cannot be read.
2. GitHub: Settings → Secrets and variables → Actions → New repository secret. Name `TSL_DATA_KEY`, value the key.
3. Vercel (project `the-slip-lab`): Settings → Environment Variables. Name `TSL_DATA_KEY`, same value, for Production and Preview.
4. Push this change. Until step 6, plain files are still committed beside the encrypted copies, so the site keeps working even if a key is missing.

## Check before the cut-over

5. After the next refresh commits `.json.enc` files, sign in as a member, open a sport page, then open the browser's developer tools → Network. Click a request such as `ncaam_board.json` and look for the response header `X-Data-Source: encrypted`. `plain` means Vercel doesn't have the key yet.

## Cut-over

6. GitHub → Actions → "Seal Member Data (one-time)" → Run workflow, type `SEAL`. This stops tracking the plain files. From then on, a workflow without the key stops with an error instead of publishing plain data.
7. Confirm `https://raw.githubusercontent.com/sboddy21/TheSlipLab/main/website/data/ncaam_board.json` returns 404.

## Undo

Before step 6: delete the `TSL_DATA_KEY` variable in Vercel and the site reads the plain files again. After step 6: revert the "Seal member data" commit in GitHub.

## Commands

`node scripts/data-vault.mjs status | unlock | lock | stage <paths> | seal`. Local tools such as `npm run boards:read` need `TSL_DATA_KEY` in your environment.

Old data already in the Git history before the cut-over stays readable there.
