/**
 * Command output reporter.
 * Emits the canonical success envelope, error envelope, paginated collection envelope,
 * and the NDJSON lifecycle event stream consumed by the SDK.
 *
 * @see docs/02-cli-specification.md
 */

// Object

export class Reporter {

  // Object

  /**
   * Creates a reporter writing to the supplied sinks.
   *
   * @param {Object} [options={}] - Reporter options
   * @param {boolean} [options.json=false] - Emit machine-readable envelopes instead of text
   * @param {Function} [options.write=console.log] - Standard output sink
   * @param {Function} [options.write_error=console.error] - Standard error sink
   */
  constructor({ json = false, write = console.log, write_error = console.error } = {}) {
    // Verifications
    if (typeof json !== 'boolean') {
      throw new TypeError('json must be a boolean')
    } else if (typeof write !== 'function' || typeof write_error !== 'function') {
      throw new TypeError('write and write_error must be functions')
    }

    this.json = json
    this.write = write
    this.write_error = write_error
  }

  // Public Methods

  /**
   * Emits a successful result.
   *
   * @param {Object|Array|null} data - Result payload
   * @param {string} [text=''] - Human-readable rendering used when JSON is disabled
   * @returns {void}
   */
  success(data, text = '') {
    if (this.json) {
      this.write(JSON.stringify({ success: true, data }))
      return
    }

    if (text.length > 0) {
      this.write(text)
    }
  }

  /**
   * Emits a failure result on the error sink.
   *
   * @param {string} message - Lowercase technical description
   * @returns {void}
   */
  error(message) {
    if (this.json) {
      this.write_error(JSON.stringify({ success: false, error: message }))
      return
    }

    this.write_error(message)
  }

  /**
   * Emits a lifecycle event on the NDJSON stream.
   *
   * @param {string} event - Stable event name
   * @param {Object} [data={}] - Event payload
   * @returns {void}
   */
  event(event, data = {}) {
    if (!this.json) {
      return
    }

    this.write(JSON.stringify({ success: true, data: Object.assign({ event }, data) }))
  }

  /**
   * Emits a human-readable progress line outside the machine stream.
   *
   * @param {string} text - Line content
   * @returns {void}
   */
  info(text) {
    if (!this.json) {
      this.write(text)
    }
  }

}
