from fastapi import FastAPI

app = FastAPI(
    title="ClientSphere Intelligence",
    version="1.0.0",
    description="Sales analytics and lead intelligence service"
)

@app.get("/health")
def health():
    return {"status": "ok", "service": "clientsphere-intelligence"}


from app.lead_processing import router as lead_processing_router
app.include_router(lead_processing_router)

from app.sales_analytics import router as sales_analytics_router
app.include_router(sales_analytics_router)
