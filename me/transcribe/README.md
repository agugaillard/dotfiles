# Voice API

From the repository root:

```bash
./install.sh
transcribe/.venv/bin/python transcribe/api.py --port 8000 --threads 4
```

The service listens at `http://127.0.0.1:8000`. The first startup downloads
approximately 670 MB of model files into `transcribe/models/`; later startups use
those local files.
