from fastapi import FastAPI

app = FastAPI(
    title="ClientSphere Intelligence",
    version="1.0.0",
    description="Sales analytics and lead intelligence service"
)

@app.get("/health")
def health():
    return {"status": "ok", "service": "clientsphere-intelligence"}
