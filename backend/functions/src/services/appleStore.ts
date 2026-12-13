import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import {
  Environment,
  SignedDataVerifier,
  type JWSRenewalInfoDecodedPayload,
  type JWSTransactionDecodedPayload,
  type ResponseBodyV2DecodedPayload,
} from "@apple/app-store-server-library"
import { APPLE_BUNDLE_ID } from "@shared/applePlans"

// Checks that purchase records really come from Apple, for this app. Every
// record the App Store hands the iPhone app, and every notice Apple's servers
// send, is signed by Apple; SignedDataVerifier checks that signature back to
// Apple's root certificate (certs/AppleRootCA-G3.cer, from
// https://www.apple.com/certificateauthority/) and that it names this app.
//
// App Store purchases are "Production"; TestFlight, Xcode and App Review use
// Apple's free test purchases ("Sandbox"). Both are accepted, and the record
// keeps which one it was.
//
// Production also needs the app's Apple ID: the number in App Store Connect
// under App Information (APPLE_APP_ID in functions/.env).

const ROOT_CERT_FILE = "AppleRootCA-G3.cer"

function loadRootCertificates(): Buffer[] {
  const candidates = [
    path.resolve(process.cwd(), "certs", ROOT_CERT_FILE),
    path.resolve(__dirname, "../../certs", ROOT_CERT_FILE),
    path.resolve(__dirname, "../../../../backend/functions/certs", ROOT_CERT_FILE),
  ]
  const found = candidates.find((candidate) => existsSync(candidate))
  if (!found) throw new Error(`Apple root certificate missing: put ${ROOT_CERT_FILE} in backend/functions/certs`)
  return [readFileSync(found)]
}

type Verifiers = { production: SignedDataVerifier | null; sandbox: SignedDataVerifier }
let verifiers: Verifiers | null = null

function getVerifiers(): Verifiers {
  if (verifiers) return verifiers
  const roots = loadRootCertificates()
  const appAppleId = Number(process.env.APPLE_APP_ID) || undefined
  if (!appAppleId) console.warn("appleStore: APPLE_APP_ID not set, so only test (Sandbox) purchases are accepted")
  verifiers = {
    production: appAppleId
      ? new SignedDataVerifier(roots, true, Environment.PRODUCTION, APPLE_BUNDLE_ID, appAppleId)
      : null,
    sandbox: new SignedDataVerifier(roots, true, Environment.SANDBOX, APPLE_BUNDLE_ID),
  }
  return verifiers
}

// Tries Production first, then Sandbox. Throws if neither accepts it.
async function verifyEither<T>(run: (verifier: SignedDataVerifier) => Promise<T>): Promise<T> {
  const { production, sandbox } = getVerifiers()
  if (production) {
    try {
      return await run(production)
    } catch (productionError) {
      try {
        return await run(sandbox)
      } catch {
        throw productionError
      }
    }
  }
  return run(sandbox)
}

export function verifyAppleTransaction(signed: string): Promise<JWSTransactionDecodedPayload> {
  return verifyEither((verifier) => verifier.verifyAndDecodeTransaction(signed))
}

export function verifyAppleRenewalInfo(signed: string): Promise<JWSRenewalInfoDecodedPayload> {
  return verifyEither((verifier) => verifier.verifyAndDecodeRenewalInfo(signed))
}

export function verifyAppleNotification(signedPayload: string): Promise<ResponseBodyV2DecodedPayload> {
  return verifyEither((verifier) => verifier.verifyAndDecodeNotification(signedPayload))
}
