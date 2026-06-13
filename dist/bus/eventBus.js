"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.bus = void 0;
const events_1 = require("events");
// ---------------------------------------------------------------------------
// Typed pub/sub wrapper
// ---------------------------------------------------------------------------
class TypedEventBus {
    emitter = new events_1.EventEmitter();
    constructor() {
        this.emitter.setMaxListeners(50);
    }
    on(event, listener) {
        this.emitter.on(event, listener);
        return this;
    }
    off(event, listener) {
        this.emitter.off(event, listener);
        return this;
    }
    emit(event, payload) {
        this.emitter.emit(event, payload);
    }
}
exports.bus = new TypedEventBus();
