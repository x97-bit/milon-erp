import type { Pool as CorePool } from "mysql2";

/** Gate every checkout (including reuse) before a consumer can begin a transaction.
 * Event listeners cannot provide this guarantee because mysql2 does not await them.
 * This adapter owns readiness only: it never constructs pools, caches or transactions. */
export function configureUtcConnectionCheckout(corePool: Pick<CorePool, "getConnection">): void {
  const acquireConnection = corePool.getConnection.bind(corePool);
  corePool.getConnection = (callback) => {
    acquireConnection((error, connection) => {
      if (error) return callback(error, connection);
      let completed = false;
      const ready = (setupError: Error | null) => {
        if (completed) return;
        completed = true;
        if (setupError) {
          // Preserve the setup error even if disposal itself fails.
          try { connection.destroy(); } catch { /* original error is authoritative */ }
          return callback(setupError, connection);
        }
        callback(null, connection);
      };
      try { connection.query("SET SESSION time_zone = '+00:00'", ready); }
      catch (setupError) {
        // A consumer callback error is not a second setup failure/callback.
        if (completed) throw setupError;
        ready(setupError instanceof Error ? setupError : new Error(String(setupError)));
      }
    });
  };
}

/** A stable, non-thenable facade. Resolve infrastructure only when it is used. */
export function lazyInfrastructure<T extends object>(initialize: () => T, inactive: Partial<T> = {}): T {
  const boundMethods = new WeakMap<object, WeakMap<Function, Function>>();
  const inspect = Symbol.for("nodejs.util.inspect.custom");
  const introspection = (property: PropertyKey) => property === "then" || property === Symbol.toStringTag || property === inspect;
  const hasInactive = (property: PropertyKey) => Object.prototype.hasOwnProperty.call(inactive, property);
  return new Proxy(Object.create(null) as T, {
    get(_target, property) {
      // Import, Promise and diagnostic introspection must never start IO.
      if (introspection(property)) return undefined;
      if (hasInactive(property)) return Reflect.get(inactive, property);
      const instance = initialize();
      const value: unknown = Reflect.get(instance, property, instance);
      if (typeof value !== "function") return value;
      let methods = boundMethods.get(instance);
      if (!methods) { methods = new WeakMap(); boundMethods.set(instance, methods); }
      let bound = methods.get(value);
      if (!bound) { bound = value.bind(instance); methods.set(value, bound!); }
      return bound;
    },
    set(_target, property, value) {
      const instance = initialize();
      return Reflect.set(instance, property, value, instance);
    },
    has(_target, property) {
      if (introspection(property)) return false;
      return hasInactive(property) || Reflect.has(initialize(), property);
    },
    ownKeys() { return Reflect.ownKeys(initialize()); },
    getOwnPropertyDescriptor(_target, property) {
      if (introspection(property)) return undefined;
      const descriptor = Reflect.getOwnPropertyDescriptor(hasInactive(property) ? inactive : initialize(), property);
      return descriptor && { ...descriptor, configurable: true };
    },
    getPrototypeOf() { return Reflect.getPrototypeOf(initialize()); },
    // The target stays empty; sealing it would invalidate forwarded descriptors.
    preventExtensions() { return false; },
  });
}
