import subprocess
from flask import Flask, request
from flask_cors import CORS

app = Flask(__name__)
CORS(app)

@app.route("/makeModel")
def makeModel():
  modelName = str(request.args.get("name"))
  prompt = "/home/ptsorange/app/webxr-steve/src/models/ に" + modelName + ".tsファイルを作り、three.jsで" + str(request.args.get("prompt")) + "を一つのモデルでモデリングしてほしいです。"
  
  cmd = [
    "opencode",
    "run",
    prompt,
    "--model",
    "opencode/deepseek-v4.1-flash-free",
    "--title",
    modelName 
  ]
  
  result = subprocess.run(cmd, capture_output=True, text=True, check=True)
  print(result.stdout)
  return "", 200

@app.route("/modifyModel")
def modify_model():
  modelName = str(request.args.get("name"))
  prompt = "/home/ptsorange/app/webxr-steve/src/models/" + modelName + ".tsのモデルを修正してほしいです。修正内容:" + str(request.args.get("prompt"))
  
  cmd = [
    "opencode",
    "run",
    prompt,
    "--model",
    "opencode/deepseek-v4.1-flash-free",
    "--title",
    modelName 
  ]
  
  result = subprocess.run(cmd, capture_output=True, text=True, check=True)
  print(result.stdout)
  return "", 200

if __name__ == "__main__":
  app.run(host="0.0.0.0", port=5000, debug=True)