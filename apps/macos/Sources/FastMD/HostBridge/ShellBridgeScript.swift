import Foundation
import WebKit

enum ShellBridgeScript {
    static let channelName = "fastmdBridge"

    static func makeStartUserScript() -> WKUserScript {
        WKUserScript(
            source: bridgeShimScriptSource,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
    }

    static func makeEndUserScript() -> WKUserScript {
        WKUserScript(
            source: endStyleScriptSource,
            injectionTime: .atDocumentEnd,
            forMainFrameOnly: true
        )
    }

    static func jsonStringLiteral(for object: Any) -> String {
        guard JSONSerialization.isValidJSONObject(object),
              let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
              let raw = String(data: data, encoding: .utf8)
        else {
            return "{}"
        }
        return raw
    }

    private static let endStyleScriptSource = """
    (() => {
      if (document.getElementById("fastmd-macos-host-style")) return;
      const style = document.createElement("style");
      style.id = "fastmd-macos-host-style";
      style.textContent = ".toolbar-actions .pin-toggle { display: none; }";
      (document.head || document.documentElement).appendChild(style);
    })();
    """

    private static let bridgeShimScriptSource = #"""
    (() => {
      if (window.__FASTMD_MACOS_BRIDGE__) return;
      const pending = new Map();
      const callbacks = new Map();
      const listeners = new Map();
      let callbackSeq = 1;
      let invokeSeq = 1;
      let listenerSeq = 1;

      function postToHost(payload) {
        const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fastmdBridge;
        if (!handler) {
          return false;
        }
        handler.postMessage(payload);
        return true;
      }

      function dispatchEvent(eventName, payload) {
        const eventListeners = listeners.get(eventName);
        if (!eventListeners) return;
        for (const [subId, cbId] of eventListeners.entries()) {
          const cb = callbacks.get(cbId);
          if (typeof cb === "function") {
            cb({ event: eventName, id: subId, payload });
          }
        }
      }

      window.__FASTMD_MACOS_BRIDGE__ = {
        resolveInvoke(invokeId, ok, result, errorMessage) {
          const entry = pending.get(invokeId);
          if (!entry) return;
          pending.delete(invokeId);
          if (ok) {
            entry.resolve(result);
          } else {
            entry.reject(new Error(errorMessage || "Host bridge invocation failed."));
          }
        },
        dispatchEvent,
        scrollBy(delta) {
          const current = window.scrollY || document.documentElement.scrollTop || 0;
          const maxScroll = Math.max(document.documentElement.scrollHeight - window.innerHeight, 0);
          window.scrollTo({
            top: Math.min(maxScroll, Math.max(0, current + Number(delta || 0))),
            behavior: "auto"
          });
        }
      };

      window.FastMD = {
        scrollBy(delta) {
          window.__FASTMD_MACOS_BRIDGE__.scrollBy(delta);
        }
      };

      if (!window.__TAURI_INTERNALS__) {
        window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
          unregisterListener(eventName, eventId) {
            const set = listeners.get(eventName);
            if (set) {
              set.delete(eventId);
              if (set.size === 0) listeners.delete(eventName);
            }
          }
        };

        window.__TAURI_INTERNALS__ = {
          transformCallback(cb, once) {
            const id = callbackSeq++;
            callbacks.set(id, (data) => {
              if (once) callbacks.delete(id);
              return cb(data);
            });
            return id;
          },
          unregisterCallback(id) {
            callbacks.delete(id);
          },
          convertFileSrc(filePath) {
            return filePath;
          },
          invoke(cmd, args) {
            if (cmd === "plugin:event|listen") {
              const eventName = args && args.event;
              const cbId = args && args.handler;
              const subId = listenerSeq++;
              if (eventName && typeof cbId === "number") {
                let map = listeners.get(eventName);
                if (!map) {
                  map = new Map();
                  listeners.set(eventName, map);
                }
                map.set(subId, cbId);
              }
              return Promise.resolve(subId);
            }
            if (cmd === "plugin:event|unlisten") {
              const eventName = args && args.event;
              const subId = args && args.eventId;
              window.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener(eventName, subId);
              return Promise.resolve(null);
            }
            if (cmd === "fastmd_bridge_message" && args && args.message) {
              const invokeId = "inv-" + invokeSeq++;
              return new Promise((resolve, reject) => {
                pending.set(invokeId, { resolve, reject });
                const ok = postToHost({
                  channel: "bridgeInvoke",
                  invokeId,
                  message: args.message
                });
                if (!ok) {
                  pending.delete(invokeId);
                  reject(new Error("macOS WKWebView bridge handler is unavailable."));
                }
              });
            }
            const invokeId = "cmd-" + invokeSeq++;
            return new Promise((resolve, reject) => {
              pending.set(invokeId, { resolve, reject });
              const ok = postToHost({
                channel: "hostCommand",
                invokeId,
                command: cmd,
                args: args || {}
              });
              if (!ok) {
                pending.delete(invokeId);
                reject(new Error("macOS WKWebView bridge handler is unavailable."));
              }
            });
          }
        };
      }
    })();
    """#
}
