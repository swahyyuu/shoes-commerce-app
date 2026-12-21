declare module "node:crypto" {
  export interface Argon2Parameters {
    message: string | Uint8Array;
    nonce: Uint8Array;
    parallelism: number;
    tagLength: number;
    memory: number;
    passes: number;
    secret?: Uint8Array;
    associatedData?: Uint8Array;
  }

  export function argon2(
    algorithm: "argon2d" | "argon2i" | "argon2id",
    parameters: Argon2Parameters,
    callback: (err: Error | null, derivedKey: Buffer) => void
  ): void;
}
