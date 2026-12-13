import os
import time

from flask import Flask, current_app, g, jsonify, request
from werkzeug.exceptions import HTTPException

from . import fileshare, messageboard, uptime
from .fileshare import MAX_FILE_BYTES
from .views import views


def create_app(test_config: dict | None = None, instance_path: str | None = None):
	"""Build the app. `test_config` overrides config (including SECRET_KEY); `instance_path` relocates file-share storage."""
	# static_folder=None: Nginx serves the frontend, and Flask has no static files of its own.
	app = Flask(__name__, instance_path=instance_path, static_folder=None)

	# The file cap plus headroom for multipart overhead. Kept below nginx's 81M so
	# oversized uploads get this app's JSON 413, not nginx's HTML one.
	app.config['MAX_CONTENT_LENGTH'] = MAX_FILE_BYTES + 1024 * 1024

	app.config.update(test_config or {})
	app.config['SECRET_KEY'] = app.config['SECRET_KEY'] or os.getenv('SECRET_KEY')
	if not app.config['SECRET_KEY']:
		raise ValueError('SECRET_KEY environment variable is not set')

	@app.errorhandler(404)
	def page_not_found(e):
		current_app.logger.warning('404 Not Found: %r from %s', request.path, request.remote_addr)
		return jsonify({'error': 'Not Found'}), 404

	# Werkzeug raises this before any view runs, so the blueprint's ApiError handler never sees it.
	@app.errorhandler(413)
	def request_too_large(e):
		return jsonify({'error': f'File exceeds the {MAX_FILE_BYTES // 1_000_000} MB limit.'}), 413

	# Every other HTTP error (405, the 500 for an unhandled exception, ...) keeps the API's JSON shape.
	@app.errorhandler(HTTPException)
	def http_error(e: HTTPException):
		return jsonify({'error': e.name}), e.code

	# Read by the footer's "How this page got here" panel; Nginx adds its own metrics alongside.
	@app.before_request
	def start_timer():
		g.request_started = time.perf_counter()

	@app.after_request
	def add_server_timing(response):
		started = g.get('request_started')
		if started is not None:
			response.headers.add(
				'Server-Timing', f'app;dur={(time.perf_counter() - started) * 1000:.1f}'
			)
		return response

	fileshare.init_app(app)
	messageboard.init_app(app)
	uptime.init_app(app)
	app.register_blueprint(views, url_prefix='/')

	return app
